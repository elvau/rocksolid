@echo off
title Rocksolid Loot-Sync
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Loot-Sync.ps1" %*
pause
