-- Studio Play payload: connects the running playtest to the helper's /studio WebSocket, shows the calibration
-- overlay, and turns the viewer's raw touches and keys into VirtualInput (protocol: Studio payload, /studio).
-- Placeholder: the T3_STUDIO_PLAY_URL token inside the URL string below (two underscores each side) = the helper's
-- /studio WebSocket URL with its token, raw (the quotes are already in this file). It appears once in this file.
-- Runs once per playtest in the client DataModel's plugin VM; a later run replaces the earlier copy:
--   rbx-studio eval --dm client --vm plugin --json --file payload.luau
-- Keeps running after eval returns. Returns one JSON string: {"started": true, "screen": {"w": n, "h": n}}.

local URL = "__T3_STUDIO_PLAY_URL__"

local CoreGui = game:GetService("CoreGui")
local HttpService = game:GetService("HttpService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local UserInputService = game:GetService("UserInputService")

local previous = shared.T3StudioPlay
if previous then
	pcall(previous.stop)
end

local player = Players.LocalPlayer
local vi = UserInputService:CreateVirtualInput()
local MOUSE1 = Enum.UserInputType.MouseButton1
local RENDER_NAME = "T3StudioPlay"

local stopped = false
local connections = {}
local socket, socketOpen = nil, false

-- Device screen: a ScreenGui with no insets spans the whole simulated screen, safe areas and top bar included.
-- VirtualInput takes device-screen pixels; GUI AbsolutePositions are offset from them by this gui's position.
local screenGui = Instance.new("ScreenGui")
screenGui.Name = "T3StudioPlay"
screenGui.Archivable = false
screenGui.IgnoreGuiInset = true
screenGui.ScreenInsets = Enum.ScreenInsets.None
screenGui.ClipToDeviceSafeArea = false
screenGui.SafeAreaCompatibility = Enum.SafeAreaCompatibility.None
screenGui.DisplayOrder = 2147483647
screenGui.ResetOnSpawn = false
local overlay = Instance.new("Frame")
overlay.Name = "Calibration"
overlay.Size = UDim2.fromScale(1, 1)
overlay.BackgroundColor3 = Color3.fromRGB(255, 0, 255)
overlay.BackgroundTransparency = 0
overlay.BorderSizePixel = 0
overlay.ZIndex = 2147483647
overlay.Visible = false
overlay.Parent = screenGui
if not pcall(function()
	screenGui.Parent = CoreGui
end) then
	screenGui.Parent = player:WaitForChild("PlayerGui")
end

local function screenSize(): Vector2
	local s = screenGui.AbsoluteSize
	return Vector2.new(math.floor(s.X + 0.5), math.floor(s.Y + 0.5))
end

local function send(message)
	if socket and socketOpen then
		pcall(function()
			socket:Send(HttpService:JSONEncode(message))
		end)
	end
end

-- Frames ---------------------------------------------------------------------------------------------------------
-- Input sent at any point in frame N is processed at the start of frame N+1. `frame` advances first thing in each
-- render step, so two button changes made at different `frame` values reach the game in different frames.

local frame = 0
local lastTransition = -1

local function canTransition(): boolean
	return frame > lastTransition
end

-- Keys -----------------------------------------------------------------------------------------------------------
-- Hardware keys from a viewer with a keyboard. Touches never become keys: a key flips
-- UserInputService.PreferredInput to keyboard, which hides the touch controls and switches a game's UI off phone.

local keysDown: { [Enum.KeyCode]: true } = {}

local function setKey(key: Enum.KeyCode, down: boolean)
	if (keysDown[key] == true) == down then
		return
	end
	keysDown[key] = if down then true else nil
	pcall(function()
		vi:SendKey(down, key)
	end)
end

local function releaseKeys()
	for key in keysDown do
		setKey(key, false)
	end
end

-- Roblox's default touch controls --------------------------------------------------------------------------------

-- The radius at which the default dynamic thumbstick reaches full speed.
local DYNAMIC_STICK_RADIUS = 20

local function visibleRect(object: Instance?): (Vector2?, Vector2?)
	if not object or not object:IsA("GuiObject") then
		return nil, nil
	end
	local node: Instance? = object
	while node and not node:IsA("LayerCollector") do
		if node:IsA("GuiObject") and not node.Visible then
			return nil, nil
		end
		node = node.Parent
	end
	if not node or not (node :: LayerCollector).Enabled then
		return nil, nil
	end
	return object.AbsolutePosition, object.AbsolutePosition + object.AbsoluteSize
end

local function inside(point: Vector2, object: Instance?): boolean
	local min, max = visibleRect(object)
	return min ~= nil and point.X >= min.X and point.Y >= min.Y and point.X <= max.X and point.Y <= max.Y
end

-- A game button over the stick area takes the touch, as it would on a phone.
local function onGameButton(playerGui: PlayerGui, touchGui: Instance, point: Vector2): boolean
	for _, object in playerGui:GetGuiObjectsAtPosition(point.X, point.Y) do
		if object:IsA("GuiButton") and object.Active and not object:IsDescendantOf(touchGui) then
			return true
		end
	end
	return false
end

-- Returns "jump", or "stick" with the stick's centre (nil = centred where the touch lands) and radius, or nil.
local function defaultControlAt(position: Vector2): (string?, Vector2?, number?)
	local playerGui = player:FindFirstChildOfClass("PlayerGui")
	local touchGui = playerGui and playerGui:FindFirstChild("TouchGui")
	local controls = touchGui and touchGui:FindFirstChild("TouchControlFrame")
	if not controls then
		return nil
	end
	local point = position + screenGui.AbsolutePosition
	if onGameButton(playerGui :: PlayerGui, touchGui :: Instance, point) then
		return nil
	end
	if inside(point, controls:FindFirstChild("JumpButton")) then
		return "jump"
	end
	if inside(point, controls:FindFirstChild("DynamicThumbstickFrame")) then
		return "stick", nil, DYNAMIC_STICK_RADIUS
	end
	local classic = controls:FindFirstChild("ThumbstickFrame") :: GuiObject?
	if inside(point, classic) then
		local c = classic :: GuiObject
		return "stick", c.AbsolutePosition + c.AbsoluteSize / 2 - screenGui.AbsolutePosition, c.AbsoluteSize.X / 2
	end
	return nil
end

-- Stick and jump -------------------------------------------------------------------------------------------------
-- The engine's one pointer cannot hold the stick and turn the camera at once, so the stick and jump button are
-- applied to the character directly, each frame, right after the default control script has written its own values.

local MOVE_NAME = "T3StudioPlayMove"
local STICK_DEAD_ZONE = 2
local stick = nil -- the touch holding the thumbstick
local jumps = 0 -- touches holding the jump button

local function stickVector(touch): Vector3
	local offset = touch.position - touch.centre
	if offset.Magnitude < STICK_DEAD_ZONE then
		return Vector3.zero
	end
	local direction = offset.Unit * math.min(1, offset.Magnitude / touch.radius)
	return Vector3.new(direction.X, 0, direction.Y)
end

local function applyMovement()
	if stick then
		player:Move(stickVector(stick), true)
	end
	if jumps > 0 then
		local character = player.Character
		local humanoid = character and character:FindFirstChildOfClass("Humanoid")
		if humanoid then
			humanoid.Jump = true
		end
	end
end

local function releaseStick()
	if stick then
		stick = nil
		pcall(function()
			player:Move(Vector3.zero, true)
		end)
	end
end

-- The pointer ----------------------------------------------------------------------------------------------------
-- The engine has one pointer, so only one finger can be a real touch at a time. The newest finger holds it; when
-- that finger lifts, the one before it gets the pointer back. One button change per frame.

local touches = {} -- viewer touch id -> { kind = "stick"|"jump"|"pointer"|"virtual", position, ... }
local stack = {} -- pointer touches still down, oldest first; the last one holds the pointer
local holder = nil -- the touch whose press the game currently sees
local taps: { Vector2 } = {} -- fingers that lifted before their press could be sent
local tapping: Vector2? = nil -- a tap whose press has been sent
local pointerAt = Vector2.zero

local function button(position: Vector2, down: boolean)
	pointerAt = position
	lastTransition = frame
	pcall(function()
		vi:SendMouseButton(position, MOUSE1, down, 1)
	end)
end

-- Where a finger that had lost the pointer presses again. On the left it is most likely a thumbstick, which only
-- keeps its direction when it is pressed where it first was and then moved; on the right it is most likely the
-- camera, which would jump by that same distance.
local function resumeAt(touch): Vector2
	if touch.pressed and touch.origin.X < screenSize().X / 2 then
		return touch.origin
	end
	return touch.position
end

local function pump()
	if not canTransition() then
		return
	end
	local top = stack[#stack]
	if tapping then
		button(tapping, false)
		tapping = nil
	elseif holder and holder ~= top then
		holder = nil
		button(pointerAt, false)
	elseif not holder and #taps > 0 then
		tapping = table.remove(taps, 1)
		button(tapping :: Vector2, true)
	elseif not holder and top then
		local position = resumeAt(top)
		top.pressed = true
		holder = top
		button(position, true)
	elseif holder and holder.position ~= pointerAt then
		pointerAt = holder.position
		pcall(function()
			vi:SendMousePosition(holder.position)
		end)
	end
end

-- Extra fingers ---------------------------------------------------------------------------------------------------
-- A game that includes StudioPlayTouch.luau takes the fingers the pointer cannot carry: while one finger holds the
-- pointer, every other finger goes to the game's own touch code through this event, so they all play at once.

local function touchBridge(): BindableEvent?
	local event = ReplicatedStorage:FindFirstChild("T3StudioPlayTouch")
	return if event and event:IsA("BindableEvent") then event else nil
end

-- InputObject.Position is in GUI space, which starts at the device screen's top-left inset corner.
local function sendVirtual(touch, id: number, phase: string, position: Vector2)
	local at = position + screenGui.AbsolutePosition
	touch.bridge:Fire(id, phase, at.X, at.Y)
end

local function onTouch(id: number, action: string, position: Vector2)
	local touch = touches[id]
	if action == "d" then
		if touch then
			return
		end
		local kind, centre, radius = defaultControlAt(position)
		if kind == "stick" and stick == nil then
			touch = { kind = "stick", position = position, centre = centre or position, radius = radius }
			stick = touch
		elseif kind == "jump" then
			touch = { kind = "jump" }
			jumps += 1
		else
			local bridge = if #stack > 0 or tapping or #taps > 0 then touchBridge() else nil
			if bridge then
				touch = { kind = "virtual", bridge = bridge }
				sendVirtual(touch, id, "down", position)
			else
				touch = { kind = "pointer", position = position, origin = position, pressed = false }
				table.insert(stack, touch)
			end
		end
		touches[id] = touch
	elseif not touch then
		return
	elseif action == "m" then
		if touch.kind == "virtual" then
			sendVirtual(touch, id, "move", position)
		elseif touch.kind ~= "jump" then
			touch.position = position
		end
	elseif action == "u" or action == "c" then
		touches[id] = nil
		if touch.kind == "virtual" then
			sendVirtual(touch, id, if action == "u" then "up" else "cancel", position)
		elseif touch.kind == "stick" then
			releaseStick()
		elseif touch.kind == "jump" then
			jumps -= 1
		else
			local index = table.find(stack, touch)
			if index then
				table.remove(stack, index)
			end
			if action == "u" and not touch.pressed and #taps < 8 then
				table.insert(taps, position)
			end
		end
	end
	pump()
end

local function releaseAll()
	for id, touch in touches do
		if touch.kind == "virtual" then
			touch.bridge:Fire(id, "cancel", 0, 0)
		end
	end
	table.clear(touches)
	table.clear(taps)
	table.clear(stack)
	jumps = 0
	releaseStick()
	releaseKeys()
	pump()
end

-- Calibration ----------------------------------------------------------------------------------------------------

local calibration = 0 -- bumped by every show and hide
local hideAt = 0

local function showCalibration(show: boolean)
	calibration += 1
	local mine = calibration
	overlay.Visible = show
	if not show then
		return
	end
	hideAt = os.clock() + 3
	local shownAt = frame
	task.spawn(function()
		-- frame advances before each render: at shownAt + 3, two whole frames have been drawn with the overlay
		while not stopped and calibration == mine and frame < shownAt + 3 do
			task.wait()
		end
		if not stopped and calibration == mine then
			send({ t = "calib", shown = true })
		end
	end)
end

-- Socket ---------------------------------------------------------------------------------------------------------

local lastScreen = Vector2.zero

local function onMessage(text: string)
	local ok, message = pcall(function()
		return HttpService:JSONDecode(text)
	end)
	if not ok or type(message) ~= "table" then
		return
	end
	if message.t == "t" and type(message.x) == "number" and type(message.y) == "number" then
		local size = screenSize()
		local position = Vector2.new(
			math.clamp(math.floor(message.x * size.X + 0.5), 0, math.max(size.X - 1, 0)),
			math.clamp(math.floor(message.y * size.Y + 0.5), 0, math.max(size.Y - 1, 0))
		)
		onTouch(message.i, message.a, position)
	elseif message.t == "k" and type(message.c) == "string" then
		local found, key = pcall(function()
			return (Enum.KeyCode :: any)[message.c]
		end)
		if found and key then
			setKey(key, message.d == true)
		end
	elseif message.t == "calib" then
		showCalibration(message.show == true)
	elseif message.t == "release" then
		releaseAll()
	end
end

local connect

local function scheduleReconnect(delaySeconds: number)
	task.delay(delaySeconds, function()
		if not stopped and not socket and RunService:IsRunning() then
			connect(math.min(delaySeconds * 2, 2))
		end
	end)
end

function connect(retryDelay: number)
	local ok, client = pcall(function()
		return HttpService:CreateWebStreamClient(Enum.WebStreamClientType.WebSocket, { Url = URL })
	end)
	if not ok then
		scheduleReconnect(retryDelay)
		return
	end
	socket, socketOpen = client, false
	local function lost()
		if socket ~= client then
			return
		end
		socket, socketOpen = nil, false
		pcall(function()
			client:Close()
		end)
		showCalibration(false)
		releaseAll()
		if not stopped then
			scheduleReconnect(retryDelay)
		end
	end
	client.Opened:Connect(function()
		if socket ~= client then
			return
		end
		socketOpen = true
		retryDelay = 0.25
		lastScreen = screenSize()
		send({ t = "hello", screen = { w = lastScreen.X, h = lastScreen.Y } })
	end)
	client.MessageReceived:Connect(function(text)
		if socket == client and not stopped then
			onMessage(text)
		end
	end)
	client.Error:Connect(lost)
	client.Closed:Connect(lost)
end

-- Lifecycle ------------------------------------------------------------------------------------------------------

RunService:BindToRenderStep(RENDER_NAME, Enum.RenderPriority.First.Value, function()
	frame += 1
	pump()
	if overlay.Visible and os.clock() > hideAt then
		showCalibration(false)
	end
end)

RunService:BindToRenderStep(MOVE_NAME, Enum.RenderPriority.Input.Value + 1, applyMovement)

table.insert(
	connections,
	screenGui:GetPropertyChangedSignal("AbsoluteSize"):Connect(function()
		task.delay(0.25, function()
			local size = screenSize()
			if not stopped and socketOpen and size ~= lastScreen and size.X > 0 and size.Y > 0 then
				lastScreen = size
				send({ t = "resized", screen = { w = size.X, h = size.Y } })
			end
		end)
	end)
)

local handle = {}
function handle.stop()
	if stopped then
		return
	end
	stopped = true
	releaseAll()
	-- let a pending release reach the game: a press and its release in one frame is dropped
	local deadline = os.clock() + 0.5
	while (holder or tapping) and os.clock() < deadline do
		task.wait()
	end
	if holder or tapping then
		lastTransition = -1
		pump()
	end
	pcall(function()
		RunService:UnbindFromRenderStep(RENDER_NAME)
		RunService:UnbindFromRenderStep(MOVE_NAME)
	end)
	for _, connection in connections do
		connection:Disconnect()
	end
	if socket then
		local client = socket
		socket, socketOpen = nil, false
		pcall(function()
			client:Close()
		end)
	end
	screenGui:Destroy()
	if shared.T3StudioPlay == handle then
		shared.T3StudioPlay = nil
	end
end
shared.T3StudioPlay = handle

connect(0.25)

local size = screenSize()
return HttpService:JSONEncode({ started = true, screen = { w = size.X, h = size.Y } })
