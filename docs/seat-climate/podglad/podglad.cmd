@echo off
rem Podglad aplikacji Seat Climate w przegladarce: http://localhost:8078  (Ctrl+C konczy)
rem Pod aplikacja jest panel udawanego auta: temperatury, zaplon, kto siedzi i czy ma zapiety pas
setlocal
set "PATH=%ProgramFiles%\nodejs;%PATH%"
start "" /min cmd /c "ping -n 16 127.0.0.1 >nul & start http://localhost:8078"
node "%~dp0panel.js"
