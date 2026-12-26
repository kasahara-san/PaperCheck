@echo off
rem Registers PaperCheck in the Start menu. Administrator rights are not needed.
setlocal
set "SOURCE=%~dp0.."
set "TARGET=%LOCALAPPDATA%\PaperCheck"
set "PYTHONW="
set "FIND=import os,sys; assert sys.version_info >= (3, 8); print(os.path.join(os.path.dirname(sys.executable), 'pythonw.exe'))"

for /f "delims=" %%P in ('py -3 -c "%FIND%" 2^>nul') do set "PYTHONW=%%P"
if not defined PYTHONW for /f "delims=" %%P in ('python -c "%FIND%" 2^>nul') do set "PYTHONW=%%P"
if not defined PYTHONW (
  echo Python 3.8 or later was not found. Install it from https://www.python.org/downloads/ and run this again.
  pause
  exit /b 1
)

robocopy "%SOURCE%\static" "%TARGET%\static" /MIR /NJH /NJS /NFL /NDL /NP >nul
if errorlevel 8 goto failed
copy /y "%SOURCE%\papercheck.py" "%TARGET%\" >nul || goto failed
copy /y "%SOURCE%\ai.py" "%TARGET%\" >nul || goto failed
copy /y "%SOURCE%\app\icon.ico" "%TARGET%\" >nul || goto failed

powershell -NoProfile -Command "$s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Programs') + '\PaperCheck.lnk'); $s.TargetPath = $env:PYTHONW; $s.Arguments = [char]34 + $env:TARGET + '\papercheck.py' + [char]34; $s.WorkingDirectory = $env:TARGET; $s.IconLocation = $env:TARGET + '\icon.ico'; $s.Save()" || goto failed
echo Done. Open PaperCheck from the Start menu.
pause
exit /b 0

:failed
echo Installation failed.
pause
exit /b 1
