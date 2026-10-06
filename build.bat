@echo off
chcp 65001 >nul
echo ========================================
echo   Story Canvas 2.0 — Windows 一键构建
echo ========================================
echo.
echo [1/2] 构建现代化前端...
cd frontend
call bun run build
if %ERRORLEVEL% neq 0 (
    echo [错误] 前端构建失败！
    pause
    exit /b 1
)
cd ..

echo.
echo [2/2] 编译 Windows 可执行文件...
if not exist "bin" mkdir bin
go build -ldflags="-s -w" -o "bin\Story Canvas.exe" .
if %ERRORLEVEL% neq 0 (
    echo [错误] Go 构建失败！
    pause
    exit /b 1
)

echo.
echo ========================================
echo   构建成功: "bin\Story Canvas.exe"
echo ========================================
pause
