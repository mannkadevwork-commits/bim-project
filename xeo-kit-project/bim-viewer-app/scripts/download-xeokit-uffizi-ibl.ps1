$ErrorActionPreference = 'Stop'

# Official Uffizi Gallery cube maps documented by xeokit SDK v2.6.114.
# These replace the previous synthetic grey test maps.
$tag = 'v2.6.114'
$base = "https://raw.githubusercontent.com/xeokit/xeokit-sdk/$tag/assets/textures"
$target = Join-Path $PSScriptRoot '..\public\assets\hci-glb-ibl'
New-Item -ItemType Directory -Force -Path $target | Out-Null

# Output names match src/engine/utils/glbStudioLighting.js.
$files = @(
  @{ Out = 'light_px.png';      Src = 'light/Uffizi_Gallery/Uffizi_Gallery_Irradiance_PX.png' },
  @{ Out = 'light_nx.png';      Src = 'light/Uffizi_Gallery/Uffizi_Gallery_Irradiance_NX.png' },
  @{ Out = 'light_py.png';      Src = 'light/Uffizi_Gallery/Uffizi_Gallery_Irradiance_PY.png' },
  @{ Out = 'light_ny.png';      Src = 'light/Uffizi_Gallery/Uffizi_Gallery_Irradiance_NY.png' },
  @{ Out = 'light_pz.png';      Src = 'light/Uffizi_Gallery/Uffizi_Gallery_Irradiance_PZ.png' },
  @{ Out = 'light_nz.png';      Src = 'light/Uffizi_Gallery/Uffizi_Gallery_Irradiance_NZ.png' },
  @{ Out = 'reflection_px.png'; Src = 'reflect/Uffizi_Gallery/Uffizi_Gallery_Radiance_PX.png' },
  @{ Out = 'reflection_nx.png'; Src = 'reflect/Uffizi_Gallery/Uffizi_Gallery_Radiance_NX.png' },
  @{ Out = 'reflection_py.png'; Src = 'reflect/Uffizi_Gallery/Uffizi_Gallery_Radiance_PY.png' },
  @{ Out = 'reflection_ny.png'; Src = 'reflect/Uffizi_Gallery/Uffizi_Gallery_Radiance_NY.png' },
  @{ Out = 'reflection_pz.png'; Src = 'reflect/Uffizi_Gallery/Uffizi_Gallery_Radiance_PZ.png' },
  @{ Out = 'reflection_nz.png'; Src = 'reflect/Uffizi_Gallery/Uffizi_Gallery_Radiance_NZ.png' }
)

# Windows PowerShell 5.1 may otherwise negotiate an older TLS version.
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch { }

foreach ($file in $files) {
  $destination = Join-Path $target $file.Out
  $temporary = "$destination.download"
  $uri = "$base/$($file.Src)"

  Write-Host "Downloading $($file.Out) ..."
  Invoke-WebRequest -Uri $uri -OutFile $temporary -UseBasicParsing -TimeoutSec 60

  $bytes = [System.IO.File]::ReadAllBytes($temporary)
  if ($bytes.Length -lt 24) {
    Remove-Item $temporary -Force -ErrorAction SilentlyContinue
    throw "Downloaded file is too small: $($file.Out)"
  }

  $signature = [byte[]](0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
  for ($i = 0; $i -lt 8; $i++) {
    if ($bytes[$i] -ne $signature[$i]) {
      Remove-Item $temporary -Force -ErrorAction SilentlyContinue
      throw "Invalid PNG signature: $($file.Out)"
    }
  }

  $width  = [int64]$bytes[16] * 16777216 + [int64]$bytes[17] * 65536 + [int64]$bytes[18] * 256 + [int64]$bytes[19]
  $height = [int64]$bytes[20] * 16777216 + [int64]$bytes[21] * 65536 + [int64]$bytes[22] * 256 + [int64]$bytes[23]
  if ($width -ne $height -or $width -le 0 -or (($width -band ($width - 1)) -ne 0)) {
    Remove-Item $temporary -Force -ErrorAction SilentlyContinue
    throw "Cubemap face must be square and power-of-two: $($file.Out) ($width x $height)"
  }

  Move-Item -Path $temporary -Destination $destination -Force
}

Write-Host "Downloaded and validated all 12 official xeokit Uffizi cubemap faces into: $target" -ForegroundColor Green
Write-Host 'Keep these maps as LinearEncoding. Do not convert them to sRGB.' -ForegroundColor Cyan
