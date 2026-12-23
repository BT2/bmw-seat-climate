@echo off
rem Podglad aplikacji Seat Climate w przegladarce: http://localhost:8077  (Ctrl+C konczy)
rem Temperatury i pasazerow udawanego auta zmienia sie w pliku auto-na-niby.json, takze w trakcie
setlocal
set "PATH=%ProgramFiles%\nodejs;%PATH%"
set "CAR=%~dp0auto-na-niby.js"
set NODE_OPTIONS=--require "%CAR:\=/%"
cd /d "%~dp0..\..\.."
start "" /min cmd /c "ping -n 16 127.0.0.1 >nul & start http://localhost:8077"
node kit\tools\emu.js bt2_seat_climate
