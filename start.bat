@echo off
setlocal EnableExtensions
title RuoYi-Vue-Plus + Vben5 One-Click Launcher

rem ============================================================
rem  RuoYi-Vue-Plus (Backend) + Vben5 (Frontend) Auto Launcher
rem  Frontend URL : http://localhost:5666/analytics
rem  Login        : admin / admin123  (Tenant: 000000)
rem  Dependencies : MySQL service, Redis, Java 17, Node/pnpm
rem ============================================================

set "ROOT=%~dp0"
set "REDIS_DIR=C:\tools\redis\Redis-8.10.1-Windows-x64-msys2"
set "BACKEND_DIR=%ROOT%RuoYi-Vue-Plus\ruoyi-admin"
set "BACKEND_JAR=%BACKEND_DIR%\target\ruoyi-admin.jar"
set "SNAIL_DIR=%ROOT%RuoYi-Vue-Plus\ruoyi-extend\ruoyi-snailjob-server"
set "SNAIL_JAR=%SNAIL_DIR%\target\ruoyi-snailjob-server.jar"
set "WEB_DIR=%ROOT%ruoyi-plus-vben5"

echo ============================================================
echo   RuoYi-Vue-Plus (Backend) + Vben5 (Frontend) Auto Launcher
echo   Frontend URL : http://localhost:5666/analytics
echo   Login        : admin / admin123  (Tenant: 000000)
echo ============================================================
echo.

rem ---- 0. Pre-check jar files ----
if not exist "%BACKEND_JAR%" (
    echo [ERROR] Backend jar not found: %BACKEND_JAR%
    echo         Please build it first: cd RuoYi-Vue-Plus ^&^& mvn clean package -DskipTests -P dev
    goto :eof
)
if not exist "%SNAIL_JAR%" (
    echo [WARN] SnailJob jar not found, SnailJob will be skipped.
    set "SKIP_SNAIL=1"
)
if not exist "%WEB_DIR%\package.json" (
    echo [ERROR] Frontend project not found: %WEB_DIR%
    goto :eof
)

rem ---- 1. MySQL service ----
sc query MySQL80 2>nul | findstr /i "RUNNING" >nul
if errorlevel 1 (
    echo [1/5] Starting MySQL service ...
    net start MySQL80 >nul 2>&1
    if errorlevel 1 (
        echo [WARN] Failed to start MySQL automatically. Please start it manually.
    )
) else (
    echo [1/5] MySQL service is running.
)

rem ---- 2. Redis ----
"%REDIS_DIR%\redis-cli.exe" -a ruoyi123 --no-auth-warning ping 2>nul | findstr /i "PONG" >nul
if errorlevel 1 (
    echo [2/5] Starting Redis on port 6379 ...
    start "Redis-Server" /min "%REDIS_DIR%\redis-server.exe" --port 6379 --requirepass ruoyi123
    timeout /t 3 /nobreak >nul
) else (
    echo [2/5] Redis is running.
)

rem ---- 3. Backend (port 8080) ----
netstat -ano | findstr /c:":8080 " | findstr /i "LISTENING" >nul
if errorlevel 1 (
    echo [3/5] Starting RuoYi-Vue-Plus backend on :8080 ...
    start "RuoYi-Backend" /d "%BACKEND_DIR%" cmd /k "java -jar target\ruoyi-admin.jar"
) else (
    echo [3/5] Backend is running on :8080.
)

rem ---- 4. SnailJob server (port 17888) ----
if not defined SKIP_SNAIL (
    netstat -ano | findstr /c:":17888 " | findstr /i "LISTENING" >nul
    if errorlevel 1 (
        echo [4/5] Starting SnailJob server on :17888 ...
        start "SnailJob-Server" /d "%SNAIL_DIR%" cmd /k "java -jar target\ruoyi-snailjob-server.jar"
    ) else (
        echo [4/5] SnailJob server is running on :17888.
    )
) else (
    echo [4/5] SnailJob skipped.
)

rem ---- 5. Frontend (port 5666) ----
netstat -ano | findstr /c:":5666 " | findstr /i "LISTENING" >nul
if errorlevel 1 (
    echo [5/5] Starting Vben5 frontend on :5666, first start may take 1-2 min ...
    start "Vben-Frontend" /d "%WEB_DIR%" cmd /k "pnpm dev:antd"
) else (
    echo [5/5] Frontend is running on :5666.
)

echo.
echo Waiting for frontend to be ready ...
set /a tries=0
:wait
set /a tries+=1
if %tries% gtr 150 (
    echo [ERROR] Frontend did not become ready within 5 minutes.
    echo         Check the "Vben-Frontend" window for errors.
    goto :eof
)
set "code=000"
for /f "delims=" %%i in ('curl -s -o nul -w "%%{http_code}" --max-time 3 http://localhost:5666/ 2^>nul') do set "code=%%i"
if "%code%"=="200" goto :open
timeout /t 2 /nobreak >nul
goto :wait

:open
echo.
echo Frontend is ready, opening browser ...
start "" "http://localhost:5666/analytics"
echo.
echo ============================================================
echo   All services started. Enjoy!
echo   Login: admin / admin123   Tenant: 000000
echo ============================================================
endlocal
