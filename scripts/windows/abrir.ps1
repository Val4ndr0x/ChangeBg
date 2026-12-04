# Lanzador de LONC para Windows (se ejecuta con "Abrir LONC.bat").
#
#  1. En el equipo del cliente (existe el archivo .lonc-cliente) baja la ultima
#     version de GitHub. En el equipo de desarrollo NO toca git.
#  2. Instala solo lo que cambio: paquetes de Node, motor de Python, modelos de IA.
#  3. Compila la app si el codigo cambio y la arranca en http://localhost:3000
#  4. Si desde la app se pulsa "Actualizar", el servidor se cierra con el codigo 75
#     y este script vuelve al paso 1 sin cerrar la ventana.
#
# Mensajes sin tildes a proposito: PowerShell 5.1 lee los .ps1 como ANSI.

# 'Continue': git/npm escriben avisos en stderr y con 'Stop' PowerShell 5.1 los trata como error.
$ErrorActionPreference = 'Continue'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $Root
$Port = if ($env:LONC_PORT) { [int]$env:LONC_PORT } else { 3000 }
$Url = "http://localhost:$Port"
$UpdateExitCode = 75
$IsClient = Test-Path (Join-Path $Root '.lonc-cliente')
$Branch = 'main'

New-Item -ItemType Directory -Force (Join-Path $Root 'logs') | Out-Null
$Log = Join-Path $Root 'logs\lanzador.log'
function Say([string]$msg, [string]$color = 'Gray') {
  Write-Host $msg -ForegroundColor $color
  Add-Content -Path $Log -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg)
}
function Fail([string]$msg) {
  Say ''
  Say "X Ocurrio un problema: $msg" 'Red'
  Say "  (detalles en $Log)" 'DarkGray'
  exit 1
}
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}
function Run([string]$exe, [string[]]$argv) {
  & $exe @argv 2>&1 | ForEach-Object { Add-Content -Path $Log -Value "    $_"; Write-Host "    $_" -ForegroundColor DarkGray }
  return $LASTEXITCODE
}
function Hash-File([string]$path) {
  if (Test-Path $path) { return (Get-FileHash $path -Algorithm SHA1).Hash } else { return 'none' }
}
function Read-Stamp([string]$path) {
  if (Test-Path $path) { return (Get-Content $path -Raw).Trim() } else { return '' }
}
function Port-Busy {
  $c = New-Object System.Net.Sockets.TcpClient
  try { $c.Connect('127.0.0.1', $Port); return $true } catch { return $false } finally { $c.Dispose() }
}

Refresh-Path
Say '=================================================='
Say ' LONC - La Oveja Negra Creativa' 'White'
Say '=================================================='

if (Port-Busy) {
  Say 'La app ya esta abierta. Abriendo el navegador...'
  Start-Process $Url
  exit 0
}

foreach ($tool in 'node', 'npm', 'ffmpeg') {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
    Fail "Falta '$tool' en este equipo. Vuelve a ejecutar 'Instalar LONC.bat'."
  }
}

# ------------------------------------------------------------ actualizar
function Update-Code {
  if (-not $IsClient) {
    Say 'Equipo de desarrollo: no se buscan actualizaciones.' 'DarkGray'
    return
  }
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Fail "Falta 'git'. Vuelve a ejecutar 'Instalar LONC.bat'." }
  Say 'Buscando actualizaciones...'
  $code = Run 'git' @('fetch', '--quiet', 'origin', $Branch)
  if ($code -ne 0) {
    Say '! No se pudo conectar con GitHub (sin internet o el token vencio). Se abre la version actual.' 'Yellow'
    return
  }
  $local = (git rev-parse HEAD).Trim()
  $remote = (git rev-parse "origin/$Branch").Trim()
  if ($local -eq $remote) { Say 'La app esta al dia.' 'Green'; return }
  Say 'Hay una actualizacion. Instalandola...' 'Cyan'
  git log --format='    - %s' "HEAD..origin/$Branch" | ForEach-Object { Say $_ 'Cyan' }
  # Solo se reemplaza el codigo: plantillas, marcos, musica y videos estan fuera de git.
  $code = Run 'git' @('reset', '--hard', '--quiet', "origin/$Branch")
  if ($code -ne 0) { Fail 'No se pudo aplicar la actualizacion.' }
  Say 'Codigo actualizado.' 'Green'
}

# ------------------------------------------------- dependencias y compilado
function Prepare-App {
  # Paquetes de Node: solo si cambio package-lock.json o faltan.
  $lockHash = Hash-File (Join-Path $Root 'package-lock.json')
  $lockStamp = Join-Path $Root 'node_modules\.lonc-lock'
  if (-not (Test-Path (Join-Path $Root 'node_modules')) -or (Read-Stamp $lockStamp) -ne $lockHash) {
    Say 'Instalando paquetes de la app (puede tardar unos minutos)...'
    if ((Run 'npm' @('install', '--no-audit', '--no-fund')) -ne 0) { Fail "Fallo 'npm install'." }
    Set-Content -Path $lockStamp -Value $lockHash
  }

  # Modelos de IA (recorte de persona, rostro, poses).
  $models = 'birefnet.onnx', 'modnet.onnx', 'face_detection_yunet.onnx', 'pose_landmarker_full.task'
  $missing = $models | Where-Object { -not (Test-Path (Join-Path $Root "server\models\$_")) -or (Get-Item (Join-Path $Root "server\models\$_")).Length -eq 0 }
  if ($missing) {
    Say 'Descargando modelos de IA (~250 MB, solo la primera vez)...'
    if ((Run 'npm' @('run', 'download-model')) -ne 0) { Fail 'No se pudieron descargar los modelos de IA. Revisa la conexion a internet.' }
  }

  # Recursos graficos por defecto.
  if (-not (Test-Path (Join-Path $Root 'public\backgrounds\default-black.jpg')) -or -not (Test-Path (Join-Path $Root 'public\frames\frame.png'))) {
    Say 'Generando recursos graficos...'
    if ((Run 'npm' @('run', 'generate-assets')) -ne 0) { Fail 'No se pudieron generar los recursos graficos.' }
  }

  # Motor de Python del Editor de Porrismo.
  $engine = Join-Path $Root 'editor-porrismo'
  $py = Join-Path $engine '.venv\Scripts\python.exe'
  $reqHash = Hash-File (Join-Path $engine 'requirements.txt')
  $reqStamp = Join-Path $engine '.venv\.lonc-req'
  if (-not (Test-Path $py) -or (Read-Stamp $reqStamp) -ne $reqHash) {
    Say 'Preparando el motor de IA de Porrismo (la primera vez descarga ~3 GB, puede tardar bastante)...'
    if (-not (Test-Path $py)) {
      if (Get-Command py -ErrorAction SilentlyContinue) { $code = Run 'py' @('-3.12', '-m', 'venv', (Join-Path $engine '.venv')) }
      else { $code = Run 'python' @('-m', 'venv', (Join-Path $engine '.venv')) }
      if ($code -ne 0 -or -not (Test-Path $py)) { Fail "No se pudo crear el entorno de Python. Vuelve a ejecutar 'Instalar LONC.bat'." }
      Run $py @('-m', 'pip', 'install', '--upgrade', 'pip') | Out-Null
    }
    if ((Run $py @('-m', 'pip', 'install', '-r', (Join-Path $engine 'requirements.txt'))) -ne 0) {
      Say '! No se pudo instalar el motor de Porrismo. El resto de la app funciona; se reintenta la proxima vez.' 'Yellow'
    } else {
      Set-Content -Path $reqStamp -Value $reqHash
    }
  }

  # Compilar si el codigo cambio desde el ultimo compilado.
  $commit = if (Get-Command git -ErrorAction SilentlyContinue) { (git rev-parse HEAD 2>$null) } else { '' }
  $buildStamp = Join-Path $Root '.output\.lonc-commit'
  $needBuild = -not (Test-Path (Join-Path $Root '.output\server\index.mjs')) -or -not $commit -or (Read-Stamp $buildStamp) -ne $commit
  if ($needBuild) {
    Say 'Compilando la app (unos minutos, solo despues de una actualizacion)...'
    if ((Run 'npm' @('run', 'build')) -ne 0) { Fail 'Fallo la compilacion de la app.' }
    if ($commit) { Set-Content -Path $buildStamp -Value $commit }
  }
}

# --------------------------------------------------------------- arranque
$firstRun = $true
while ($true) {
  Update-Code
  Prepare-App

  Say ''
  Say 'Iniciando LONC...' 'White'
  $env:PORT = "$Port"
  $env:NODE_ENV = 'production'
  $env:LONC_LAUNCHER = '1'
  if ($IsClient) { $env:LONC_UPDATES = '1' } else { Remove-Item Env:LONC_UPDATES -ErrorAction SilentlyContinue }
  $server = Start-Process -FilePath 'node' -ArgumentList '.output/server/index.mjs' -WorkingDirectory $Root -NoNewWindow -PassThru
  # Sin leer Handle ahora, PowerShell 5.1 deja ExitCode vacio al terminar (y no se detecta el 75).
  $null = $server.Handle

  if ($firstRun) {
    for ($i = 0; $i -lt 60 -and -not (Port-Busy); $i++) { Start-Sleep -Seconds 1 }
    if (-not (Port-Busy)) { Fail 'La app no respondio a tiempo. Cierra esta ventana e intenta de nuevo.' }
    if (-not $env:LONC_NO_BROWSER) { Start-Process $Url }
    $firstRun = $false
  }
  Say '=================================================='
  Say " LONC esta funcionando en $Url" 'Green'
  Say ' No cierres esta ventana mientras uses la app.'
  Say '=================================================='

  $server.WaitForExit()
  $exit = $server.ExitCode
  if ($exit -eq $UpdateExitCode) {
    Say ''
    Say 'Actualizacion pedida desde la app. Reiniciando...' 'Cyan'
    continue
  }
  Say "La app se cerro (codigo $exit)."
  if ($exit -ne 0) { exit 1 }
  exit 0
}
