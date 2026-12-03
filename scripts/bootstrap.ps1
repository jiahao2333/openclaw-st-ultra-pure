param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$ForwardArgs
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$PortableNodeDir = Join-Path $RepoRoot 'runtime\node'
$PortableNodeExe = Join-Path $PortableNodeDir 'node.exe'
$TargetNodeVersion = 'v24.23.0'

# Exact OpenClaw 2026.12+ engine requirement: >=24.16.0 <25 || >=26.1.0 (excludes v25.x, v26.0.x, and pre-releases)
function Test-NodeCompatible([string]$ExePath) {
  try {
    $ver = (& $ExePath -v 2>$null).Trim()
    if ($ver -match '^v(\d+)\.(\d+)\.(\d+)$') {
      $maj = [int]$Matches[1]
      $min = [int]$Matches[2]
      if (($maj -eq 24 -and $min -ge 16) -or ($maj -eq 26 -and $min -ge 1) -or ($maj -gt 26)) {
        return $true
      }
    }
  } catch {}
  return $false
}

function Resolve-BootstrapProxy([string[]]$CliArgs) {
  $cliProxy = $null
  for ($i = 0; $i -lt $CliArgs.Count; $i++) {
    $a = $CliArgs[$i]
    if ($a -like '--proxy=*') {
      $cliProxy = $a.Substring(8).Trim()
    } elseif ($a -eq '--proxy' -and ($i + 1) -lt $CliArgs.Count) {
      $cliProxy = $CliArgs[$i + 1].Trim()
      $i++
    }
  }
  if ($null -ne $cliProxy) {
    if ($cliProxy -ieq 'none' -or $cliProxy -ieq 'direct' -or $cliProxy -eq '') { return 'none' }
    if ($cliProxy -notmatch '^[a-zA-Z0-9]+://') { return "http://$cliProxy" }
    return $cliProxy
  }
  $envP = ($env:HTTPS_PROXY, $env:HTTP_PROXY | Where-Object { $_ } | Select-Object -First 1)
  if ($envP) { return $envP.Trim() }
  return ''
}

$SelectedNode = $null
if (Test-Path -LiteralPath $PortableNodeExe) {
  if (Test-NodeCompatible $PortableNodeExe) {
    $SelectedNode = $PortableNodeExe
  }
}

if (-not $SelectedNode) {
  $sysNode = Get-Command node -ErrorAction SilentlyContinue
  if ($sysNode -and (Test-NodeCompatible $sysNode.Source)) {
    $SelectedNode = $sysNode.Source
  }
}

if (-not $SelectedNode) {
  $arch = if ([Environment]::Is64BitOperatingSystem) { 'x64' } else { 'x86' }
  if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { $arch = 'arm64' }
  $zipName = "node-$TargetNodeVersion-win-$arch.zip"
  $url = "https://nodejs.org/dist/$TargetNodeVersion/$zipName"
  $shaUrl = "https://nodejs.org/dist/$TargetNodeVersion/SHASUMS256.txt"
  $runtimeBase = Join-Path $RepoRoot 'runtime'
  New-Item -ItemType Directory -Force -Path $runtimeBase | Out-Null
  $zipPath = Join-Path $runtimeBase $zipName
  $shaFile = Join-Path $runtimeBase 'SHASUMS256.txt'

  $bootProxy = Resolve-BootstrapProxy $ForwardArgs
  $curlProxyArgs = @()
  if ($bootProxy -eq 'none') {
    $curlProxyArgs = @('--noproxy', '*')
  } elseif ($bootProxy) {
    $curlProxyArgs = @('--proxy', $bootProxy)
  }

  Write-Host "[Bootstrap] OpenClaw requires Node.js >=24.16.0 <25 || >=26.1.0." -ForegroundColor Cyan
  Write-Host "[Bootstrap] Downloading portable Node.js $TargetNodeVersion ($arch) into ./runtime/node ..." -ForegroundColor Cyan
  & curl.exe -fL --retry 3 @curlProxyArgs -o $zipPath $url
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to download portable Node.js from $url"
  }

  Write-Host "[Bootstrap] Verifying official Node.js SHA-256 checksum ..." -ForegroundColor Cyan
  & curl.exe -fsSL --retry 3 @curlProxyArgs -o $shaFile $shaUrl
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $shaFile)) {
    Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
    throw "Failed to download official checksum file from $shaUrl"
  }
  $expectedHash = $null
  foreach ($line in (Get-Content -LiteralPath $shaFile -Encoding UTF8)) {
    if ($line -match '^([0-9a-fA-F]{64})\s+\*?(\S+)$' -and $Matches[2] -eq $zipName) {
      $expectedHash = $Matches[1].ToLowerInvariant()
      break
    }
  }
  Remove-Item -LiteralPath $shaFile -Force -ErrorAction SilentlyContinue
  if (-not $expectedHash) {
    Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
    throw "Could not find official SHA-256 entry for $zipName in $shaUrl"
  }
  $actualHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $zipPath).Hash.ToLowerInvariant()
  if ($actualHash -ne $expectedHash) {
    Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
    throw "SHA-256 verification failed for $zipName! Expected $expectedHash, got $actualHash"
  }
  Write-Host "[Bootstrap] SHA-256 verified OK ($actualHash)." -ForegroundColor Green

  $extractTmp = Join-Path $runtimeBase '_extract_tmp'
  if (Test-Path -LiteralPath $extractTmp) { Remove-Item -LiteralPath $extractTmp -Recurse -Force }
  Expand-Archive -LiteralPath $zipPath -DestinationPath $extractTmp -Force
  $innerFolder = Join-Path $extractTmp "node-$TargetNodeVersion-win-$arch"
  if (Test-Path -LiteralPath $PortableNodeDir) { Remove-Item -LiteralPath $PortableNodeDir -Recurse -Force }
  Move-Item -LiteralPath $innerFolder -Destination $PortableNodeDir
  Remove-Item -LiteralPath $extractTmp -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
  $SelectedNode = $PortableNodeExe
  Write-Host "[Bootstrap] Portable Node.js ready: $(& $SelectedNode -v)" -ForegroundColor Green
}

$env:PATH = "$(Split-Path -Parent $SelectedNode);$env:PATH"
& $SelectedNode (Join-Path $PSScriptRoot 'setup.mjs') @ForwardArgs
exit $LASTEXITCODE
