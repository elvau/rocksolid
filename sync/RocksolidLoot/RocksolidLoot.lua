-- WoW schreibt SavedVariables nur bei /reload, Logout und Spielende auf die Platte.
-- Deshalb wird genau dann eine JSON-Zeile pro Vergabe erzeugt, im Format von data/loot.json.
-- Notizen, Votes und ersetzte Ausrüstung bleiben absichtlich draußen: Die Seite ist öffentlich.

local SHORT = { ['"'] = '\\"', ["\\"] = "\\\\", ["\n"] = "\\n", ["\r"] = "\\r", ["\t"] = "\\t" }

local function quote(value)
	return '"' .. tostring(value or ""):gsub('[%c"\\]', function(char)
		return SHORT[char] or string.format("\\u%04x", char:byte())
	end) .. '"'
end

local function toLine(player, award)
	local link = award.lootWon or ""
	local itemID = link:match("item:(%d+)")
	local name = link:match("%[(.+)%]")
	local year, month, day = tostring(award.date):match("^(%d%d%d%d)/(%d%d)/(%d%d)$")
	if not (award.id and itemID and name and year) then return end

	local equipLoc = select(4, C_Item.GetItemInfoInstant(tonumber(itemID)))
	local instance = tostring(award.instance or ""):gsub("%-(%d+) Player$", " (%1)")
	return "{" .. table.concat({
		'"id":' .. quote(award.id),
		'"player":' .. quote(player),
		'"class":' .. quote(award.class),
		'"date":' .. quote(year .. "-" .. month .. "-" .. day),
		'"time":' .. quote(tostring(award.time or ""):sub(1, 5)),
		'"itemID":' .. itemID,
		'"item":' .. quote(name),
		'"response":' .. quote(award.response),
		'"instance":' .. quote(instance),
		'"boss":' .. quote(award.boss),
		'"slot":' .. quote(equipLoc),
		'"owner":' .. quote(award.owner),
	}, ",") .. (award.isAwardReason and ',"isAwardReason":true}' or "}")
end

local function save()
	local lines = {}
	for player, awards in pairs(RCLootCouncil:GetHistoryDB()) do
		for _, award in pairs(awards) do
			lines[#lines + 1] = toLine(player, award)
		end
	end
	RocksolidLootDB = { lines = lines }
	return #lines
end

local frame = CreateFrame("Frame")
frame:RegisterEvent("PLAYER_LOGOUT")
frame:SetScript("OnEvent", save)

SLASH_ROCKSOLIDLOOT1 = "/rsloot"
SlashCmdList.ROCKSOLIDLOOT = function()
	print("Rocksolid Loot: " .. save() .. " Vergaben werden gespeichert.")
	ReloadUI()
end
