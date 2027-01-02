<#
  打包脚本 —— 生成可直接拖进 chrome://extensions 的 zip
  用法：powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1
  版本号只有一个来源：manifest.json
#>
param(
  [string]$OutDir = "dist"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = $PSScriptRoot
$manifestPath = Join-Path $root "manifest.json"
if (-not (Test-Path $manifestPath)) { throw "找不到 manifest.json：$manifestPath" }

$manifest = Get-Content $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $manifest.version
$displayName = $manifest.name
if ($displayName -match '^__MSG_(.+)__$' -and $manifest.default_locale) {
  $msgKey = $Matches[1]
  $msgPath = Join-Path (Join-Path (Join-Path $root "_locales") $manifest.default_locale) "messages.json"
  if (Test-Path $msgPath) {
    $msgs = Get-Content $msgPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($msgs.$msgKey -and $msgs.$msgKey.message) {
      $displayName = $msgs.$msgKey.message
    }
  }
}
$slug = ($displayName -replace '[\\/:*?"<>|\s]', '-')

if (-not [System.IO.Path]::IsPathRooted($OutDir)) { $OutDir = Join-Path $root $OutDir }
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir -Force | Out-Null }

$zipPath = Join-Path $OutDir "$slug-v$version.zip"
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }

$files = @(Get-ChildItem -Path $root -File | Where-Object {
  $_.Extension -in '.json', '.js', '.css', '.html', '.md' -and $_.Name -notmatch '(?i)-test\.js$'
} | Select-Object -ExpandProperty FullName)

$iconDir = Join-Path $root "icons"
if (Test-Path $iconDir) {
  $files += Get-ChildItem -Path $iconDir -File -Filter "icon*.png" | Where-Object {
    $_.Name -notmatch "_source"
  } | Select-Object -ExpandProperty FullName
}

$mlDir = Join-Path $root "ml"
if (Test-Path $mlDir) {
  $files += Get-ChildItem -Path $mlDir -File -Filter "*.js" | Where-Object {
    $_.Name -notmatch '(?i)-test\.js$'
  } | Select-Object -ExpandProperty FullName
}

foreach ($rel in @("dl/srnet.js", "dl/dl-pass.js")) {
  $full = Join-Path $root $rel
  if (Test-Path $full -PathType Leaf) { $files += $full }
}

$weightsDir = Join-Path $root "dl/weights"
if (Test-Path $weightsDir) {
  $files += Get-ChildItem -Path $weightsDir -File | Where-Object {
    $_.Extension -in @(".bin", ".json")
  } | Select-Object -ExpandProperty FullName
}

$localesDir = Join-Path $root "_locales"
if (Test-Path $localesDir) {
  $files += Get-ChildItem -Path $localesDir -Recurse -File -Filter "*.json" | Select-Object -ExpandProperty FullName
}

$files = $files | Sort-Object -Unique

$zip = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($f in $files) {
    $rel = $f.Substring($root.Length + 1).Replace('\', '/')
    [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $zip, $f, $rel, [System.IO.Compression.CompressionLevel]::Optimal
    )
  }
} finally {
  $zip.Dispose()
}

# 校验 manifest 与声明的资源完整性
$check = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
try {
  $names = $check.Entries | ForEach-Object { $_.FullName }
  if ($names -notcontains "manifest.json") { throw "打包结果里没有 manifest.json" }
  $entry = $check.Entries | Where-Object { $_.FullName -eq "manifest.json" }
  $reader = New-Object System.IO.StreamReader($entry.Open())
  $zipped = $reader.ReadToEnd() | ConvertFrom-Json
  $reader.Close()
  if ($zipped.version -ne $version) { throw "包内版本 $($zipped.version) 与源文件 $version 不一致" }

  $declared = @()
  foreach ($cs in $zipped.content_scripts) {
    if ($cs.js) { $declared += $cs.js }
    if ($cs.css) { $declared += $cs.css }
  }
  foreach ($war in $zipped.web_accessible_resources) {
    if ($war.resources) { $declared += $war.resources }
  }

  if ($zipped.default_locale) {
    $declared += "_locales/$($zipped.default_locale)/messages.json"
  }

  $missing = @()
  foreach ($d in $declared) {
    if ($d -match "\*") {
      $prefix = ($d -split "\*")[0]
      if (-not ($names | Where-Object { $_.StartsWith($prefix) })) {
        $missing += $d
      }
      continue
    }
    if ($names -notcontains $d) { $missing += $d }
  }
  if ($missing) { throw "包里缺少 manifest 引用的文件：$($missing -join ', ')" }
} finally {
  $check.Dispose()
}

$size = [math]::Round((Get-Item $zipPath).Length / 1KB, 1)
Write-Host "✅ 已生成 $zipPath" -ForegroundColor Green
Write-Host "   版本 $version · $($files.Count) 个文件 · $size KB"
