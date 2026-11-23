@echo off
REM Forzar a Windows a usar la carpeta actual del script
cd /d "%~dp0"

echo ==============================================
echo   INICIANDO FINCONTROL Y SERVIDOR API
echo ==============================================
echo.

REM Iniciar el servidor API en segundo plano con python
start /B python api_server.py

echo [*] Servidor API iniciado en el puerto 8081.
echo [*] Abriendo interfaz en el navegador...
echo.

REM Abrir el archivo index.html en el navegador predeterminado
start index.html

echo Todo listo. Puedes cerrar esta ventana cuando dejes de usar la aplicacion.
pause
