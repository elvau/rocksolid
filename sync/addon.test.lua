-- Test des Addons ohne WoW: lua5.1 sync/addon.test.lua (aus dem Repo-Ordner)
local printed, onEvent = {}, nil
print, unpack = function(text) printed[#printed + 1] = text end, unpack or table.unpack
RCTokenTable = { [100] = {} }
C_Item = { GetItemInfoInstant = function(id) return tonumber(tostring(id):match("%d+")), nil, nil, "INVTYPE_HEAD", nil, 4, 1 end }
Item = { CreateFromItemID = function(_, id)
	return {
		IsItemEmpty = function() return false end, ContinueOnItemLoad = function(_, done) done() end,
		GetItemLink = function() return "|cffa335ee|Hitem:" .. id .. "::|h[Echt " .. id .. "]|h|r" end,
	}
end }
function CreateFrame() return { RegisterEvent = function() end, SetScript = function(_, _, handler) onEvent = handler end } end
SlashCmdList, ReloadUI = {}, function() end

local history = {}
local RED, BLUE = { 1, 0, 0, 1 }, { 0, 0, 1, 1 }
RCLootCouncil = {
	lootDB = { keys = { factionrealm = "Horde - normal" } },
	GetHistoryDB = function() return history end,
	Getdb = function() return { responses = { default = {
		{ text = "Major Upgrade", color = RED }, { text = "Minor Upgrade", color = BLUE }, PASS = { text = "Pass", color = BLUE },
	} } } end,
}

local function award(id, response, extra)
	local entry = { id = id, class = "MAGE", date = "2026/12/20", time = "21:00:05", lootWon = "|Hitem:5::|h[Ring]|h", response = response,
		responseID = 1, color = RED, isAwardReason = false, instance = "Hyjal Summit-40 Player", boss = "B", owner = "L", note = "geheim", votes = 3 }
	for key, value in pairs(extra or {}) do entry[key] = value end
	return entry
end
local function line(id, flag, player, response, date)
	return table.concat({ id, flag, player, "MAGE", date or "2026-12-20", "21:00", "5", "Ring", response, "Hyjal Summit (40)", "B", "L" }, "\t")
end
-- Ein Durchlauf wie /reload: abmelden, Addon neu laden, anmelden.
local function reload(...)
	if onEvent then onEvent(nil, "PLAYER_LOGOUT") end
	RocksolidLootWeb = select("#", ...) > 0 and "rocksolid\t1\t" .. select("#", ...) .. "\n" .. table.concat({ ... }, "\n") or nil
	dofile("sync/RocksolidLoot/RocksolidLoot.lua")
	onEvent(nil, "PLAYER_LOGIN")
end
local function uploaded()
	onEvent(nil, "PLAYER_LOGOUT")
	return table.concat(RocksolidLootDB.lines, "\n")
end
local function start(db)
	history, RocksolidLootDB, onEvent, printed = db, nil, nil, {}
end
local function check(ok, what) if not ok then error(what, 2) end end

-- Fremde Vergaben kommen dazu, werden aber nie hochgeladen. Eigene unveränderte bleiben unberührt.
local mine = award("10-1", "Major Upgrade")
start({ A = { mine } })
reload(line("10-1", "", "A", "Minor Upgrade"), line("20-1", "", "B", "Minor Upgrade"), line("5-1", "", "A", "Major Upgrade", "2026-12-01"))
check(mine.response == "Major Upgrade" and not mine.rocksolid, "eigene Vergabe verändert")
check(#history.A == 2 and history.A[2] == mine, "älterer Eintrag steht nicht vorn")
local other = history.B[1]
check(other.responseID == 2 and other.color[3] == 1 and other.date == "2026/12/20" and other.time == "21:00:00", "Eintrag unvollständig")
check(other.instance == "Hyjal Summit-40 Player" and other.lootWon:find("Echt 5"), "Instanz oder Link falsch")
check(uploaded():find("10-1", 1, true) and not uploaded():find("20-1", 1, true) and not uploaded():find("5-1", 1, true), "Fremdes hochgeladen")
check(printed[1]:find("2 neu, 0 geändert, 0 gelöscht"), printed[1])

-- Noch einmal derselbe Stand: nichts ändert sich.
printed = {}
reload(line("10-1", "", "A", "Major Upgrade"), line("20-1", "", "B", "Minor Upgrade"), line("5-1", "", "A", "Major Upgrade", "2026-12-01"))
check(#printed == 0 and #history.A == 2 and #history.B == 1, "zweiter Lauf ändert etwas")

-- Fremde Vergabe auf der Seite geändert und danach verschwunden.
reload(line("20-1", "edit", "C", "Major Upgrade"))
check(not history.B and history.C[1].response == "Major Upgrade" and history.A[1] == mine and #history.A == 1, "fremde Vergabe nicht nachgeführt")
reload(line("10-1", "", "A", "Major Upgrade"))
check(not history.C, "verschwundene Vergabe noch da")

-- Korrektur: gilt im Addon, hochgeladen wird das Original. Zurückgenommen ist alles wie vorher.
mine = award("10-1", "Major Upgrade")
start({ A = { mine } })
reload(line("10-1", "edit", "B", "Minor Upgrade"))
check(not history.A and history.B[1] == mine and mine.response == "Minor Upgrade" and mine.responseID == 2 and mine.note == "geheim", "Korrektur fehlt")
check(uploaded():find('"player":"A"', 1, true) and uploaded():find("Major Upgrade", 1, true) and not uploaded():find("Minor", 1, true), "Original nicht hochgeladen")
reload(line("10-1", "edit", "A", "Offspec/PVP"))
check(history.A[1].response == "Offspec/PVP" and mine.responseID == "DEFAULT" and mine.rocksolid.response == "Major Upgrade", "zweite Korrektur falsch")
reload(line("10-1", "", "A", "Major Upgrade"))
check(history.A[1] == mine and mine.response == "Major Upgrade" and mine.responseID == 1 and mine.color == RED and not mine.rocksolid, "nicht zurückgesetzt")

-- Gelöscht und wiederhergestellt: der volle Eintrag kommt zurück, mit Notiz.
reload(line("10-1", "gone", "A", "Major Upgrade"))
check(not history.A, "nicht gelöscht")
reload(line("10-1", "gone", "A", "Major Upgrade"))
reload(line("10-1", "", "A", "Major Upgrade"))
check(history.A[1] == mine and mine.note == "geheim" and not next(RocksolidLootDB.deleted), "nicht wiederhergestellt")

-- Antwort, die nur der Lootmeister als Knopf hat: ID und Farbe kommen aus der vorhandenen Historie.
start({ A = { award("10-1", "BIS - Phase", { responseID = 4, typeCode = "default" }) } })
reload(line("10-1", "", "A", "BIS - Phase"), line("20-1", "", "B", "BIS - Phase"))
check(history.B[1].responseID == 4 and history.B[1].color[1] == 1, "Antwort nicht aus der Historie gelernt")
mine = award("10-1", "Major Upgrade")
start({ A = { mine } })
reload(line("10-1", "", "A", "Major Upgrade"))

-- Kein oder ein unvollständiger Stand ändert nichts.
reload()
RocksolidLootWeb = "rocksolid\t1\t2\n" .. line("10-1", "gone", "A", "Major Upgrade")
onEvent(nil, "PLAYER_LOGIN")
check(history.A[1] == mine, "unvollständiger Stand übernommen")

-- Historie ohne unseren Loot bleibt leer, bis dort jemand /rsloot benutzt.
start({ X = { award("99-1", "Major Upgrade") } })
reload(line("20-1", "", "B", "Minor Upgrade"))
check(not history.B, "fremde Historie gefüllt")
SlashCmdList.ROCKSOLIDLOOT()
reload(line("20-1", "", "B", "Minor Upgrade"))
check(history.B, "nach /rsloot nicht übernommen")

io.write("Addon: alles in Ordnung\n")
