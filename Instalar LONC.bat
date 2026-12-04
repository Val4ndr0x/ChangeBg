@echo off
rem ==================================================================
rem  Instalador de LONC para Windows. Doble clic y listo.
rem  Puedes pegar aqui el token de GitHub (solo lectura) para que el
rem  cliente no tenga que escribir nada:
set "LONC_TOKEN="
rem ==================================================================
setlocal
set "LONC_BAT=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = Get-Content -LiteralPath $env:LONC_BAT -Raw; $m = '#PS' + '-START'; Invoke-Expression $s.Substring($s.IndexOf($m))"
echo.
pause
exit /b

#PS-START
# Lo que sigue es PowerShell. Mensajes sin tildes a proposito (consola de Windows).
$ErrorActionPreference = 'Continue'
$Repo = 'github.com/Val4ndr0x/LONC-SUIT.git'
$Dir = Join-Path $env:USERPROFILE 'LONC'

function Say([string]$msg, [string]$color = 'Gray') { Write-Host $msg -ForegroundColor $color }
function Fail([string]$msg) { Say ''; Say "X $msg" 'Red'; exit 1 }
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Has([string]$cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }
function Install-Tool([string]$id, [string]$name) {
  Say "Instalando $name (una sola vez)..." 'Cyan'
  winget install -e --id $id --silent --accept-source-agreements --accept-package-agreements | Out-Host
  Refresh-Path
}

Say '=================================================='
Say ' Instalador de LONC - La Oveja Negra Creativa' 'White'
Say '=================================================='
Say ''

if (-not (Has 'winget')) {
  Fail 'Este Windows no tiene "winget". Instala "Instalador de aplicacion" desde la Microsoft Store y vuelve a abrir este archivo.'
}

Refresh-Path
if (-not (Has 'git')) { Install-Tool 'Git.Git' 'Git' }
if (-not (Has 'node')) { Install-Tool 'OpenJS.NodeJS.LTS' 'Node.js' }
if (-not (Has 'ffmpeg')) { Install-Tool 'Gyan.FFmpeg' 'ffmpeg' }
$hasPy = (Has 'py') -and ((& py -3.12 --version 2>$null) -match '3\.12')
if (-not $hasPy) { Install-Tool 'Python.Python.3.12' 'Python 3.12' }

foreach ($t in 'git', 'node', 'ffmpeg') {
  if (-not (Has $t)) { Fail "No se pudo instalar '$t'. Reinicia el computador y vuelve a abrir este instalador." }
}

# Token de acceso al repositorio privado (solo lectura).
$token = $env:LONC_TOKEN
if (-not $token) {
  Say ''
  Say 'Pega el codigo de acceso que te dio La Oveja Negra y presiona Enter' 'White'
  Say '(clic derecho pega el texto en esta ventana):' 'DarkGray'
  $token = (Read-Host 'Codigo').Trim()
}
if (-not $token) { Fail 'Sin codigo de acceso no se puede descargar la app.' }
$url = "https://x-access-token:$token@$Repo"

if (Test-Path (Join-Path $Dir '.git')) {
  Say "La app ya esta en $Dir. Actualizando el acceso..." 'Cyan'
  git -C $Dir remote set-url origin $url
} else {
  Say ''
  Say "Descargando la app en $Dir ..." 'Cyan'
  git clone --branch main $url $Dir | Out-Host
  if ($LASTEXITCODE -ne 0) { Fail 'No se pudo descargar la app. Revisa el codigo de acceso y la conexion a internet.' }
}
# Marca este equipo como "cliente": el lanzador buscara actualizaciones al abrir.
Set-Content -Path (Join-Path $Dir '.lonc-cliente') -Value 'Equipo del cliente: actualizaciones automaticas activadas.'

# Acceso directo en el escritorio.
$desktop = [Environment]::GetFolderPath('Desktop')
$sc = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $desktop 'LONC.lnk'))
$sc.TargetPath = Join-Path $Dir 'Abrir LONC.bat'
$sc.WorkingDirectory = $Dir
$ico = Join-Path $Dir 'public\favicon.ico'
if (Test-Path $ico) { $sc.IconLocation = $ico }
$sc.Description = 'Abrir LONC'
$sc.Save()

Say ''
Say 'Listo. En el escritorio quedo el icono "LONC" para abrir la app.' 'Green'
Say 'Ahora se abre por primera vez: instala el resto y puede tardar bastante (motor de IA).' 'Green'
Say ''
Start-Process -FilePath (Join-Path $Dir 'Abrir LONC.bat') -WorkingDirectory $Dir
