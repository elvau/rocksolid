-- WoW schreibt SavedVariables nur bei /reload, Logout und Spielende auf die Platte.
-- Deshalb wird genau dann eine JSON-Zeile pro Vergabe erzeugt, im Format von data/loot.json.
--
-- In die andere Richtung legt Loot-Sync den Stand der Webseite in Web.lua ab. Beim Einloggen und nach /reload kommt er in
-- die Historie. Was dabei am Eintrag geändert wurde, steht in entry.rocksolid:
--   { web = true }         von der Webseite geholt, gehört also nicht zu unserem Upload
--   { player, response … } Original vor der Korrektur durch das LC. Nur das wird hochgeladen.
--
-- Notizen, Votes und ersetzte Ausrüstung bleiben absichtlich draußen: Die Seite ist öffentlich.

local SHORT = { ['"'] = '\\"', ["\\"] = "\\\\", ["\n"] = "\\n", ["\r"] = "\\r", ["\t"] = "\\t" }

local function quote(value)
	return '"' .. tostring(value or ""):gsub('[%c"\\]', function(char)
		return SHORT[char] or string.format("\\u%04x", char:byte())
	end) .. '"'
end

local function toLine(player, award)
	local original = award.rocksolid or award
	if original.web then return end
	local link = award.lootWon or ""
	local itemID = link:match("item:(%d+)")
	local name = link:match("%[(.+)%]")
	local year, month, day = tostring(award.date):match("^(%d%d%d%d)/(%d%d)/(%d%d)$")
	if not (award.id and itemID and name and year) then return end

	local equipLoc = select(4, C_Item.GetItemInfoInstant(tonumber(itemID)))
	local instance = tostring(award.instance or ""):gsub("%-(%d+) Player$", " (%1)")
	return "{" .. table.concat({
		'"id":' .. quote(award.id),
		'"player":' .. quote(original.player or player),
		'"class":' .. quote(original.class),
		'"date":' .. quote(year .. "-" .. month .. "-" .. day),
		'"time":' .. quote(tostring(award.time or ""):sub(1, 5)),
		'"itemID":' .. itemID,
		'"item":' .. quote(name),
		'"response":' .. quote(original.response),
		'"instance":' .. quote(instance),
		'"boss":' .. quote(award.boss),
		'"slot":' .. quote(equipLoc),
		'"owner":' .. quote(award.owner),
	}, ",") .. (original.isAwardReason and ',"isAwardReason":true}' or "}")
end

local function save()
	local lines = {}
	for player, awards in pairs(RCLootCouncil:GetHistoryDB()) do
		for _, award in pairs(awards) do
			lines[#lines + 1] = toLine(player, award)
		end
	end
	RocksolidLootDB.lines = lines
	return #lines
end

local FIELDS = { "id", "flag", "player", "class", "date", "time", "itemID", "item", "response", "instance", "boss", "owner" }

-- Stand der Webseite als Liste, oder nil, wenn keiner da oder er unvollständig ist.
local function readWeb()
	local count = tonumber((RocksolidLootWeb or ""):match("^rocksolid\t1\t(%d+)"))
	if not count then return end
	local list = {}
	for line in RocksolidLootWeb:gmatch("\n([^\n]+)") do
		local entry, i = {}, 0
		for value in (line .. "\t"):gmatch("([^\t]*)\t") do
			i = i + 1
			if FIELDS[i] then entry[FIELDS[i]] = value end
		end
		if i ~= #FIELDS then return end
		list[#list + 1] = entry
	end
	return #list == count and list or nil
end

-- Antworttext -> Eintrag oder Knopf mit derselben Antwort. Erst zählt die eigene Historie: Sie kennt die Knöpfe des
-- Lootmeisters, das eigene Profil hat vielleicht andere. RCLootCouncil filtert und sortiert nach der ID.
local responses
local function learnResponses(history)
	responses = {}
	for id, button in pairs(RCLootCouncil:Getdb().responses.default or {}) do
		if type(button) == "table" and button.text then responses[button.text] = { responseID = id, color = button.color } end
	end
	for _, awards in pairs(history) do
		for _, entry in pairs(awards) do
			if entry.response and entry.responseID and not entry.isAwardReason and not entry.rocksolid then
				responses[entry.response] = { responseID = entry.responseID, color = entry.color, typeCode = entry.typeCode }
			end
		end
	end
end

local function setResponse(entry, text)
	local known = responses[text] or { responseID = "DEFAULT" }
	entry.response, entry.responseID, entry.typeCode = text, known.responseID, known.typeCode
	entry.color = { unpack(known.color or { 1, 1, 1, 1 }) }
	entry.isAwardReason = false
end

local ORIGINAL = { "class", "response", "responseID", "color", "isAwardReason", "typeCode" }
local function copy(from, to)
	for _, key in ipairs(ORIGINAL) do to[key] = from[key] end
	return to
end

local function newEntry(web)
	local itemID = tonumber(web.itemID)
	local _, _, _, _, _, itemClass, itemSubClass = C_Item.GetItemInfoInstant(itemID)
	local entry = {
		id = web.id, class = web.class, date = web.date:gsub("-", "/"), time = web.time .. ":00", owner = web.owner,
		instance = web.instance:gsub(" %((%d+)%)$", "-%1 Player"), boss = web.boss,
		lootWon = string.format("|cffa335ee|Hitem:%d::::::::60:::::|h[%s]|h|r", itemID, web.item),
		tierToken = RCTokenTable and RCTokenTable[itemID] and true or nil, iClass = itemClass, iSubClass = itemSubClass,
		rocksolid = { web = true },
	}
	setResponse(entry, web.response)
	-- Der echte Link kommt, sobald der Client das Item kennt.
	local item = Item:CreateFromItemID(itemID)
	if not item:IsItemEmpty() then
		item:ContinueOnItemLoad(function() entry.lootWon = item:GetItemLink() or entry.lootWon end)
	end
	return entry
end

-- Trägt den Stand der Webseite in die Historie ein. Fremde Vergaben kommen dazu, Korrekturen und Löschungen des LC
-- gelten auch hier. Alles andere bleibt, wie es ist, auch Vergaben, die die Webseite noch nicht kennt.
local function applyWeb(history, realm)
	local web = readWeb()
	RocksolidLootWeb = nil
	if not web then return end

	local found = {}
	for player, awards in pairs(history) do
		for _, entry in pairs(awards) do
			if entry.id then found[entry.id] = { player = player, entry = entry } end
		end
	end
	-- Ein Charakter auf einem anderen Server oder der anderen Fraktion hat eine eigene Historie. Dort hat unser Loot
	-- nichts verloren, außer jemand hat dort /rsloot benutzt.
	if not RocksolidLootDB.home[realm] then
		for _, line in ipairs(web) do
			if found[line.id] then RocksolidLootDB.home[realm] = true end
		end
		if not RocksolidLootDB.home[realm] then return end
	end

	learnResponses(history)
	local touched = {}
	local function put(player, entry)
		history[player] = history[player] or {}
		table.insert(history[player], entry)
		touched[player] = true
		found[entry.id] = { player = player, entry = entry }
	end
	local function take(id)
		local player, entry = found[id].player, found[id].entry
		for i = #history[player], 1, -1 do
			if history[player][i] == entry then table.remove(history[player], i) end
		end
		if #history[player] == 0 then history[player] = nil end
		found[id] = nil
		return player, entry
	end

	local added, changed, removed = 0, 0, 0
	local deleted, known = RocksolidLootDB.deleted, {}
	for _, line in ipairs(web) do
		local id = line.id
		known[id] = true
		if line.flag == "gone" then
			if found[id] then
				local player, entry = take(id)
				if not (entry.rocksolid and entry.rocksolid.web) then deleted[id] = { player = player, entry = entry } end
				removed = removed + 1
			end
		else
			if not found[id] and deleted[id] then
				put(deleted[id].player, deleted[id].entry)
				added = added + 1
			elseif not found[id] then
				put(line.player, newEntry(line))
				added = added + 1
			end
			deleted[id] = nil

			local player, entry = found[id].player, found[id].entry
			local original = entry.rocksolid
			if line.flag == "edit" or original and original.web then
				if player ~= line.player or entry.response ~= line.response or entry.class ~= line.class then
					entry.rocksolid = original or copy(entry, { player = player })
					if entry.response ~= line.response then setResponse(entry, line.response) end
					entry.class = line.class
					if player ~= line.player then put(line.player, select(2, take(id))) end
					changed = changed + 1
				end
			elseif original then -- Korrektur auf der Webseite zurückgenommen
				copy(original, entry)
				entry.rocksolid = nil
				if player ~= original.player then put(original.player, select(2, take(id))) end
				changed = changed + 1
			end
		end
	end
	-- Von der Webseite geholt und dort inzwischen verschwunden, zum Beispiel nachträglich zu Disenchant geändert.
	for id, award in pairs(found) do
		if not known[id] and award.entry.rocksolid and award.entry.rocksolid.web then known[id] = "weg" end
	end
	for id, state in pairs(known) do
		if state == "weg" then
			take(id)
			removed = removed + 1
		end
	end

	-- RCLootCouncil hält die letzten Einträge der Liste für die neuesten.
	local function when(entry) return table.concat({ entry.date or "", entry.time or "", entry.id or "" }, " ") end
	for player in pairs(touched) do
		if history[player] then table.sort(history[player], function(a, b) return when(a) < when(b) end) end
	end
	if added + changed + removed > 0 then
		print(string.format("Rocksolid Loot: von der Webseite übernommen: %d neu, %d geändert, %d gelöscht.", added, changed, removed))
	end
end

local function currentRealm()
	return RCLootCouncil.lootDB.keys.factionrealm
end

local frame = CreateFrame("Frame")
frame:RegisterEvent("PLAYER_LOGIN")
frame:RegisterEvent("PLAYER_LOGOUT")
frame:SetScript("OnEvent", function(_, event)
	RocksolidLootDB = RocksolidLootDB or {}
	RocksolidLootDB.deleted = RocksolidLootDB.deleted or {} -- vom LC gelöschte Vergaben, falls es sie wiederherstellt
	RocksolidLootDB.home = RocksolidLootDB.home or {} -- Historien, die zur Gilde gehören
	if event == "PLAYER_LOGIN" then
		applyWeb(RCLootCouncil:GetHistoryDB(), currentRealm())
	else
		save()
	end
end)

SLASH_ROCKSOLIDLOOT1 = "/rsloot"
SlashCmdList.ROCKSOLIDLOOT = function()
	RocksolidLootDB.home[currentRealm()] = true
	print("Rocksolid Loot: " .. save() .. " Vergaben werden gespeichert.")
	ReloadUI()
end
