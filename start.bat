@echo off
cd /d "%~dp0"
start "CardBeamz" cmd /k python server.py
timeout /t 1 /nobreak >nul
start "" http://127.0.0.1:8765/control.html
