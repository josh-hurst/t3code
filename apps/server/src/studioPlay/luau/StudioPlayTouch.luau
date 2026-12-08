--!strict
-- Studio Play touch: lets T3 Code's Studio Play put more than one finger into a playtest.
--
-- Roblox Studio accepts one injected touch at a time, so Studio Play can make only one finger a real touch. Every
-- other finger that is down at the same moment is sent here instead, and comes out of the signals below looking
-- like a touch InputObject (same fields, kept up to date for as long as the finger is down). Real input passes
-- through untouched, so on a phone, and in a published game, this is UserInputService and nothing more.
--
-- Copy this file into your game (a client-side ModuleScript) and, in the code that reads touches:
--   UserInputService.InputBegan / InputChanged / InputEnded  ->  StudioPlayTouch.InputBegan / ...
--   someGuiObject.InputBegan                                 ->  StudioPlayTouch.guiInputBegan(someGuiObject)
-- An extra finger cannot press a button that only listens to Activated or MouseButton1Click.

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local UserInputService = game:GetService("UserInputService")
local Players = game:GetService("Players")

-- Studio Play looks for a BindableEvent of this name in ReplicatedStorage and fires (finger, phase, x, y) on it:
-- phase "down" | "move" | "up" | "cancel", x and y in InputObject.Position's space.
local EVENT_NAME = "T3StudioPlayTouch"

export type Connection = { Disconnect: (self: Connection) -> () }
export type Signal<T...> = { Connect: (self: Signal<T...>, handler: (T...) -> ()) -> Connection }

local function newSignal()
	local handlers: { (...any) -> () } = {}
	local signal = {}
	function signal:Connect(handler: (...any) -> ())
		table.insert(handlers, handler)
		return {
			Disconnect = function()
				local index = table.find(handlers, handler)
				if index then
					table.remove(handlers, index)
				end
			end,
		}
	end
	local function fire(...: any)
		for _, handler in table.clone(handlers) do
			task.spawn(handler, ...)
		end
	end
	return signal, fire
end

local began, fireBegan = newSignal()
local changed, fireChanged = newSignal()
local ended, fireEnded = newSignal()
UserInputService.InputBegan:Connect(fireBegan)
UserInputService.InputChanged:Connect(fireChanged)
UserInputService.InputEnded:Connect(fireEnded)

local guiFire: { [GuiObject]: (...any) -> () } = setmetatable({}, { __mode = "k" }) :: any

local StudioPlayTouch = {
	InputBegan = (began :: any) :: Signal<InputObject, boolean>,
	InputChanged = (changed :: any) :: Signal<InputObject, boolean>,
	InputEnded = (ended :: any) :: Signal<InputObject, boolean>,
}

-- `gui.InputBegan`, which also fires when an extra Studio Play finger lands on `gui`.
function StudioPlayTouch.guiInputBegan(gui: GuiObject): Signal<InputObject>
	local signal, fire = newSignal()
	gui.InputBegan:Connect(fire)
	guiFire[gui] = fire
	return (signal :: any) :: Signal<InputObject>
end

if RunService:IsStudio() and RunService:IsClient() and RunService:IsRunning() then
	local fingers: { [number]: any } = {}

	-- What the engine does for a real touch: front to back, until a GuiObject that sinks input.
	local function land(input: any, x: number, y: number): boolean
		local player = Players.LocalPlayer
		local playerGui = player and player:FindFirstChildOfClass("PlayerGui")
		if not playerGui then
			return false
		end
		local ok, objects = pcall(playerGui.GetGuiObjectsAtPosition, playerGui, x, y)
		if not ok then
			return false
		end
		for _, object in objects :: { GuiObject } do
			local fire = guiFire[object]
			if fire then
				fire(input)
			end
			if object.Active then
				return true
			end
		end
		return false
	end

	local event = Instance.new("BindableEvent")
	event.Name = EVENT_NAME
	event.Archivable = false
	event.Event:Connect(function(finger: number, phase: string, x: number, y: number)
		local position = Vector3.new(x, y, 0)
		local input = fingers[finger]
		if phase == "down" then
			if input then
				return
			end
			input = {
				UserInputType = Enum.UserInputType.Touch,
				UserInputState = Enum.UserInputState.Begin,
				KeyCode = Enum.KeyCode.Unknown,
				Position = position,
				Delta = Vector3.zero,
				IsA = function(_, className: string)
					return className == "InputObject"
				end,
			}
			fingers[finger] = input
			fireBegan(input, land(input, x, y))
		elseif input then
			input.Delta = position - input.Position
			input.Position = position
			if phase == "move" then
				input.UserInputState = Enum.UserInputState.Change
				fireChanged(input, false)
			else
				fingers[finger] = nil
				input.UserInputState = if phase == "up" then Enum.UserInputState.End else Enum.UserInputState.Cancel
				fireEnded(input, false)
			end
		end
	end)
	event.Parent = ReplicatedStorage
end

return StudioPlayTouch
