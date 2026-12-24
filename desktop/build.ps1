# GliderSim.exe を作る。Windows 付属の C# コンパイラーだけを使い、ダウンロードはしない
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot; $lib = Join-Path $PSScriptRoot 'lib'
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"

# WebView2 の部品（Microsoft 署名済み）。lib に無ければ Office に入っているものを写す
$names = 'Microsoft.Web.WebView2.Core.dll', 'WebView2Loader.dll'
foreach ($n in $names) {
  $to = Join-Path $lib $n
  if (-not (Test-Path $to)) {
    $from = Join-Path "$env:ProgramFiles\Microsoft Office\root\Office16\ADDINS\Microsoft Power Query for Excel Integrated\bin" $n
    if (-not (Test-Path $from)) { throw "$n がありません。NuGet の Microsoft.Web.WebView2 から desktop\lib に置いてください。" }
    New-Item -ItemType Directory -Force $lib | Out-Null; Copy-Item $from $to
  }
  if ((Get-AuthenticodeSignature $to).Status -ne 'Valid') { throw "$n の署名を確認できません。" }
}

$opt = @('/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001', "/out:$root\GliderSim.exe",
  '/r:System.dll', '/r:System.Core.dll', '/r:System.Drawing.dll', '/r:System.Windows.Forms.dll', "/r:$lib\$($names[0])",
  "/resource:$lib\$($names[0]),WebView2.Core.dll", "/resource:$lib\$($names[1]),WebView2Loader.dll")
foreach ($f in 'index.html', 'mcp.html', 'css/style.css', 'js/engine.js', 'js/shared.js', 'js/explore.js', 'js/host.js', 'js/charts.js', 'js/shape.js', 'js/tunnel.js', 'js/app.js', 'js/mcp.js') { $opt += "/resource:$root\$($f.Replace('/', '\')),www/$f" }
& $csc $opt "$PSScriptRoot\GliderSim.cs"
if ($LASTEXITCODE) { throw 'ビルドに失敗しました。' }
Get-Item "$root\GliderSim.exe" | Select-Object Name, Length
