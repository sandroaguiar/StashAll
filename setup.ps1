# Setup do StashAll (derivado do StashBR / StacherQuick de WolvePlex463): registra o helper no navegador
# e confere se o yt-dlp e o ffmpeg existem. Rode pelo setup.bat (sem administrador; tudo fica no seu usuario).
# -Yes: nunca pergunta (baixa yt-dlp/ffmpeg/deno se faltarem).
param([switch]$Yes)
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$hostDir = Join-Path $root "host"
$tools = Join-Path $root "tools"
$stacher = Join-Path $env:USERPROFILE ".stacher"

function Say($t, $c = "Gray") { Write-Host $t -ForegroundColor $c }
Say "`nStashAll - instalação`n" Cyan

# 1. Python (needs tkinter for the folder picker)
$py = $null
$probe = 'import sys, tkinter; print(sys.executable)'
foreach ($cand in @(@("py", "-3"), @("python"), @("python3"))) {
    try {
        $exe = $cand[0]; $rest = @($cand | Select-Object -Skip 1)
        $out = & $exe @rest -c $probe 2>$null
        if ($LASTEXITCODE -eq 0 -and $out -and (Test-Path $out.Trim())) { $py = $out.Trim(); break }
    } catch {}
}
if (-not $py) {
    Say "Python 3 não foi encontrado." Red
    Say "Instale em https://www.python.org/downloads/ (deixe 'tcl/tk' marcado) e rode o setup.bat de novo."
    exit 1
}
Say "Python: $py" Green
Set-Content -Path (Join-Path $hostDir "host.bat") -Encoding ASCII -Value "@echo off`r`n`"$py`" -u `"%~dp0host.py`" %*"

# 2. Register the helper with every Chromium browser
$json = Join-Path $hostDir "com.stashall.host.json"
$keys = @(
    "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.stashall.host",        # Chrome, Opera, Vivaldi
    "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.stashall.host",
    "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.stashall.host",
    "HKCU:\Software\Chromium\NativeMessagingHosts\com.stashall.host",
    "HKCU:\Software\Vivaldi\NativeMessagingHosts\com.stashall.host"
)
foreach ($k in $keys) {
    New-Item -Path $k -Force | Out-Null
    Set-ItemProperty -Path $k -Name "(default)" -Value $json
}
Say "Helper registrado para Chrome, Brave, Edge, Opera, Vivaldi e Chromium." Green

# 2b. Firefox uses its own manifest (allowed_extensions instead of allowed_origins)
$ffJson = Join-Path $hostDir "com.stashall.host.firefox.json"
$ffKey = "HKCU:\Software\Mozilla\NativeMessagingHosts\com.stashall.host"
New-Item -Path $ffKey -Force | Out-Null
Set-ItemProperty -Path $ffKey -Name "(default)" -Value $ffJson
Say "Helper registrado para o Firefox." Green

# 3. yt-dlp / ffmpeg / deno
function Have($name) {
    (Test-Path (Join-Path $stacher "$name.exe")) -or (Test-Path (Join-Path $tools "$name.exe")) -or (Get-Command $name -ErrorAction SilentlyContinue)
}
if (Test-Path (Join-Path $stacher "yt-dlp.exe")) {
    Say "Stacher7 encontrado: usando o yt-dlp e o ffmpeg dele." Green
} elseif ((Have "yt-dlp") -and (Have "ffmpeg")) {
    Say "yt-dlp e ffmpeg encontrados." Green
} else {
    Say "O Stacher7 não está instalado e o yt-dlp/ffmpeg não foram encontrados."
    $a = if ($Yes) { "y" } else { Read-Host "Baixar yt-dlp, ffmpeg e deno para $tools agora? (cerca de 150 MB) [S/n]" }
    if ($a -notmatch '^[nN]') {
        New-Item -ItemType Directory -Force $tools | Out-Null
        $tmp = Join-Path $env:TEMP "stashall-setup"
        New-Item -ItemType Directory -Force $tmp | Out-Null
        $ProgressPreference = "SilentlyContinue"
        if (-not (Have "yt-dlp")) {
            Say "Baixando o yt-dlp..."
            Invoke-WebRequest "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe" -OutFile (Join-Path $tools "yt-dlp.exe")
        }
        if (-not (Have "ffmpeg")) {
            Say "Baixando o ffmpeg..."
            $z = Join-Path $tmp "ffmpeg.zip"
            Invoke-WebRequest "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip" -OutFile $z
            Expand-Archive $z -DestinationPath (Join-Path $tmp "ff") -Force
            Get-ChildItem (Join-Path $tmp "ff") -Recurse -Include ffmpeg.exe, ffprobe.exe | Copy-Item -Destination $tools -Force
        }
        if (-not (Have "deno")) {
            Say "Baixando o deno..."
            $z = Join-Path $tmp "deno.zip"
            Invoke-WebRequest "https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip" -OutFile $z
            Expand-Archive $z -DestinationPath $tools -Force
        }
        Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
        Say "Ferramentas instaladas em $tools" Green
    } else {
        Say "Pulado. Instale o Stacher7, ou coloque yt-dlp.exe e ffmpeg.exe em $tools, e recarregue a extensão." Yellow
    }
}

Say "`nPronto. Agora instale a extensão:" Cyan
Say "  Firefox:"
Say "    Instale o .xpi assinado (veja o README), ou, para um teste rápido, abra"
Say "    about:debugging#/runtime/this-firefox -> Carregar extensão temporária -> extension\manifest.json"
Say "  Chromium (Brave, Chrome, Edge...):"
Say "    brave://extensions (ou chrome://, edge://) -> Modo do desenvolvedor -> Carregar sem compactação -> pasta 'extension'"
Say "  Depois clique no ícone do StashAll: a bolinha deve ficar verde.`n"
