-- Studio Play: put the Device Simulator back as simulator-start.luau found it.
-- Reads what simulator-start.luau kept under the Edit session's CoreGui; does nothing when that is not there, so
-- it is safe to run whether or not the start script ever ran.
-- Runs in the Edit DataModel's plugin VM (works during Play too):
--   rbx-studio eval --dm edit --vm plugin --json --file simulator-restore.luau
-- Returns one JSON string: {"restored": false}, or {"restored": true, "device": "<id or default>",
-- "orientation": "<Enum name>"} with the state after restoring.

local CoreGui = game:GetService("CoreGui")
local Simulator = game:GetService("StudioDeviceSimulatorService")
local HttpService = game:GetService("HttpService")

local stash = CoreGui:FindFirstChild("T3StudioPlaySimulator")
if not stash then
	return HttpService:JSONEncode({ restored = false })
end
local previous = HttpService:JSONDecode((stash :: StringValue).Value)
stash:Destroy()
local orientation = Enum.ScreenOrientation[previous.orientation]

-- Orientation can only be set while a phone or tablet is active, and it survives a device change and
-- StopSimulationAsync, so set it before switching the simulator off.
local function setOrientation()
	if Simulator:GetOrientationAsync() ~= orientation then
		pcall(function()
			Simulator:SetOrientationAsync(orientation)
		end)
	end
end

if previous.device == "default" then
	if Simulator:GetDeviceAsync() ~= "default" then
		setOrientation()
		Simulator:StopSimulationAsync()
	end
else
	if Simulator:GetDeviceAsync() ~= previous.device then
		Simulator:SetDeviceAsync(previous.device)
	end
	if previous.resolution then
		local ok, current = pcall(function()
			return Simulator:GetResolutionAsync()
		end)
		if not ok or current ~= Vector2.new(previous.resolution.w, previous.resolution.h) then
			Simulator:SetResolutionAsync(previous.resolution.w, previous.resolution.h)
		end
	end
	setOrientation()
end

return HttpService:JSONEncode({
	restored = true,
	device = Simulator:GetDeviceAsync(),
	orientation = Simulator:GetOrientationAsync().Name,
})
