-- Studio Play: put the Device Simulator on the phone preset nearest the viewer's shape.
-- Placeholder: the T3_ASPECT token on the ASPECT line (written with two underscores each side) = viewer long side /
-- short side, as a number literal. It appears once in this file.
-- Runs in the Edit DataModel before Play starts, as a step of the `rbx-studio run` plan that then starts Play, so
-- it only runs once this session holds the Studio and the game boots as a phone.
-- What was set before is kept in a value under the Edit session's CoreGui (never saved with the place) for
-- simulator-restore.luau, which therefore works without being told anything.
-- Returns one JSON string: {"device": "<id>", "orientation": "<Enum name>"}.

local ASPECT = __T3_ASPECT__

local CoreGui = game:GetService("CoreGui")
local Simulator = game:GetService("StudioDeviceSimulatorService")
local HttpService = game:GetService("HttpService")
local StarterGui = game:GetService("StarterGui")

local STASH = "T3StudioPlaySimulator"

local previous = {
	device = Simulator:GetDeviceAsync(), -- "default" = simulator off
	orientation = Simulator:GetOrientationAsync().Name,
}
if previous.device ~= "default" then
	local ok, resolution = pcall(function()
		return Simulator:GetResolutionAsync()
	end)
	if ok and typeof(resolution) == "Vector2" then
		previous.resolution = { w = resolution.X, h = resolution.Y }
	end
end

-- Newer iPhones win ties (iphone_17_pro over iphone_16_pro at the same size).
local function preference(id: string): number
	local generation = string.match(id, "^iphone_(%d+)")
	if generation then
		return 1000 + tonumber(generation) * 10 + (if string.find(id, "_pro") then 1 else 0)
	end
	return 0
end

local best, bestDiff, bestPreference = nil, math.huge, -1
for _, id in Simulator:GetDeviceListAsync() do
	local ok, info = pcall(function()
		return Simulator:GetDeviceInfoAsync(id)
	end)
	if ok and info.DeviceForm == Enum.DeviceForm.Phone and not info.IsCustom and info.Width > 0 and info.Height > 0 then
		local long, short = math.max(info.Width, info.Height), math.min(info.Width, info.Height)
		local diff = math.abs(long / short - ASPECT)
		local pref = preference(id)
		if diff < bestDiff - 0.005 or (math.abs(diff - bestDiff) <= 0.005 and pref > bestPreference) then
			best, bestDiff, bestPreference = id, diff, pref
		end
	end
end
assert(best, "no phone preset in the Device Simulator")

local orientation = if StarterGui.ScreenOrientation == Enum.ScreenOrientation.Portrait
	then Enum.ScreenOrientation.Portrait
	else Enum.ScreenOrientation.LandscapeRight

-- A stash already there is from a session that never restored: what it holds is still the state to go back to.
if not CoreGui:FindFirstChild(STASH) then
	local stash = Instance.new("StringValue")
	stash.Name = STASH
	stash.Archivable = false
	stash.Value = HttpService:JSONEncode(previous)
	stash.Parent = CoreGui
end

Simulator:SetDeviceAsync(best)
Simulator:SetOrientationAsync(orientation)

return HttpService:JSONEncode({
	device = best,
	orientation = orientation.Name,
})
