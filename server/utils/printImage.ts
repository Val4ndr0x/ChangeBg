/**
 * Imprime una imagen en la impresora elegida, en macOS (CUPS / lp) o en Windows
 * (System.Drawing vía PowerShell: sin diálogos ni visores, ajustada a 10x15 cm).
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'

const execFileAsync = promisify(execFile)

const SETTINGS_FILE = path.resolve('server/printing/settings.json')

export interface PrintSettings {
  /** Nombre exacto de la impresora; null = la predeterminada del sistema. */
  printer: string | null
}

export function readPrintSettings(): PrintSettings {
  try {
    const s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'))
    return { printer: typeof s?.printer === 'string' && s.printer ? s.printer : null }
  } catch {
    return { printer: null }
  }
}

export function writePrintSettings(s: PrintSettings) {
  fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true })
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(s, null, 2))
}

/** La variable de entorno PRINT_PRINTER_NAME manda sobre lo elegido en la app. */
export function selectedPrinter(): string | null {
  return process.env.PRINT_PRINTER_NAME || readPrintSettings().printer
}

function encodePs(script: string) {
  return Buffer.from(script, 'utf16le').toString('base64')
}

// Los datos (ruta, impresora) van por variables de entorno: nunca se mezclan con el código.
const WINDOWS_PRINT_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$script:img = [System.Drawing.Image]::FromFile($env:LONC_PRINT_FILE)
try {
  $doc = New-Object System.Drawing.Printing.PrintDocument
  if ($env:LONC_PRINT_PRINTER) { $doc.PrinterSettings.PrinterName = $env:LONC_PRINT_PRINTER }
  if (-not $doc.PrinterSettings.IsValid) { throw "Impresora no encontrada: $($doc.PrinterSettings.PrinterName)" }
  $doc.DocumentName = [IO.Path]::GetFileName($env:LONC_PRINT_FILE)
  # Sin ventana de "Imprimiendo..."
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
  $doc.DefaultPageSettings.Landscape = ($script:img.Width -gt $script:img.Height)
  # Papel 10x15 cm / 4x6 in (en centésimas de pulgada: 400x600) si la impresora lo ofrece.
  $paper = $doc.PrinterSettings.PaperSizes | Where-Object {
    [math]::Abs([math]::Min($_.Width, $_.Height) - 400) -le 15 -and [math]::Abs([math]::Max($_.Width, $_.Height) - 600) -le 25
  } | Select-Object -First 1
  if ($paper) { $doc.DefaultPageSettings.PaperSize = $paper }
  $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins 0, 0, 0, 0
  if ($doc.PrinterSettings.PrinterName -eq 'Microsoft Print to PDF' -and $env:LONC_PRINT_PDF) {
    # Para pruebas: guarda el PDF sin preguntar dónde.
    $doc.PrinterSettings.PrintToFile = $true
    $doc.PrinterSettings.PrintFileName = $env:LONC_PRINT_PDF
  }
  $doc.add_PrintPage({
    param($sender, $e)
    $g = $e.Graphics
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $pw = [double]$e.PageBounds.Width
    $ph = [double]$e.PageBounds.Height
    # Llena toda la hoja (recorta lo mínimo) para que no queden bordes blancos.
    $scale = [math]::Max($pw / $script:img.Width, $ph / $script:img.Height)
    $dw = $script:img.Width * $scale
    $dh = $script:img.Height * $scale
    $dx = ($pw - $dw) / 2 - $e.PageSettings.HardMarginX
    $dy = ($ph - $dh) / 2 - $e.PageSettings.HardMarginY
    $g.DrawImage($script:img, [single]$dx, [single]$dy, [single]$dw, [single]$dh)
    $e.HasMorePages = $false
  })
  $doc.Print()
  Write-Output "OK $($doc.PrinterSettings.PrinterName)"
} finally {
  $script:img.Dispose()
}
`

export async function printImage(filePath: string): Promise<string> {
  const printer = selectedPrinter()

  if (process.platform === 'win32') {
    const { stdout } = await execFileAsync(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePs(WINDOWS_PRINT_SCRIPT)],
      {
        env: {
          ...process.env,
          LONC_PRINT_FILE: filePath,
          LONC_PRINT_PRINTER: printer ?? '',
          LONC_PRINT_PDF: path.join(path.dirname(filePath), 'printed', path.basename(filePath).replace(/\.(png|jpe?g)$/i, '') + '.pdf')
        },
        timeout: 120000,
        windowsHide: true
      }
    )
    return stdout.trim().replace(/^OK\s*/, '') || 'predeterminada'
  }

  await execFileAsync('lp', printer ? ['-d', printer, filePath] : [filePath])
  return printer ?? 'predeterminada'
}

export interface PrinterInfo { name: string, isDefault: boolean }

export async function listPrinters(): Promise<PrinterInfo[]> {
  if (process.platform === 'win32') {
    const script = `Get-CimInstance Win32_Printer | Select-Object Name, Default | ConvertTo-Json -Compress`
    const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePs(script)], { windowsHide: true, timeout: 20000 })
    const raw = JSON.parse(stdout.trim() || '[]')
    return (Array.isArray(raw) ? raw : [raw]).map((p: any) => ({ name: String(p.Name), isDefault: !!p.Default }))
  }
  const [{ stdout: list }, def] = await Promise.all([
    execFileAsync('lpstat', ['-p']).catch(() => ({ stdout: '' })),
    execFileAsync('lpstat', ['-d']).catch(() => ({ stdout: '' }))
  ])
  const defaultName = /:\s*(\S+)\s*$/.exec(def.stdout.trim())?.[1]
  return list.split('\n')
    .map((l) => /^(?:printer|impresora)\s+(\S+)/i.exec(l)?.[1])
    .filter((n): n is string => !!n)
    .map((name) => ({ name, isDefault: name === defaultName }))
}
