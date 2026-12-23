"""StashAll native messaging host (from StashBR, itself based on StacherQuick by WolvePlex463).

Talks to the browser extension over stdin/stdout (native messaging framing; same for Chromium and Firefox)
and runs yt-dlp / ffmpeg / deno: Stacher7's copies if installed, else the StashAll tools folder or PATH.

Besides single downloads it runs batches: a list of course lessons, one video after another, each
saved under its own folder and file name (Course/NN - Module/NN - Lesson [720p].mp4).

One process per browser port. A download runs in a worker thread so the main loop
can still receive {"action": "cancel"} while it is running.
"""
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import threading
import urllib.request

STACHER = os.path.join(os.path.expanduser("~"), ".stacher")
# Our own tools folder (next to host\), for people without Stacher.
OWN_TOOLS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools")


def find_tool(name):
    """Stacher's copy first, then StashAll's tools folder, then anything on PATH."""
    for d in (STACHER, OWN_TOOLS):
        p = os.path.join(d, name + ".exe")
        if os.path.exists(p):
            return p
    return shutil.which(name)


YTDLP = find_tool("yt-dlp")
FFMPEG = find_tool("ffmpeg")
DENO = find_tool("deno")
TOOLS_FROM = ("stacher" if YTDLP and YTDLP.startswith(STACHER)
              else "own" if YTDLP and YTDLP.startswith(OWN_TOOLS)
              else "path" if YTDLP else None)

# Video: resolution cap ("best" or a height like 1080) and output container.
QUALITIES = {"best", "2160", "1440", "1080", "720", "480", "360", "240", "144"}
CONTAINERS = {"mp4", "mkv", "webm", "avi"}


LANG_RE = re.compile(r"^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$")


def clean_lang(code):
    """A language code like "pt-BR" or "de-DE" (as yt-dlp names an audio track), or "" for the default track."""
    code = str(code or "").strip()
    return code if LANG_RE.match(code) else ""


def video_args(container, quality, audio_lang=""):
    """yt-dlp options for a video download.

    -S res:H = the largest resolution not above H (or the smallest one, if none is that low).
    audio_lang: pick the audio track in that language (a dubbed YouTube video); if the video has no
    such track, the usual default (original) track is used.
    """
    res = "res:%s" % quality if quality in QUALITIES and quality != "best" else "res"
    lang = clean_lang(audio_lang)
    ba = "ba[language=%s]" % lang if lang else "ba"
    # "bv" (video-only streams) first: "bv*" can pick YouTube's ready-made file (format 18, English audio inside)
    # and then the chosen language is never used.
    pick = "bv+%s/bv*+%s/bv*+ba/b" % (ba, ba) if lang else "bv*+ba/b"
    if container == "webm":
        w = "bv*[ext=webm]+ba[ext=webm]/bv*+ba/b"
        if lang:
            w = "bv[ext=webm]+ba[ext=webm][language=%s]/bv+%s/bv*+%s/%s" % (lang, ba, ba, w)
        return ["-f", w, "-S", res + ",vcodec:vp9,acodec:opus", "--merge-output-format", "webm"]
    if container == "mkv":
        return ["-f", pick, "-S", res, "--merge-output-format", "mkv"]
    if container == "avi":
        # AVI can't hold YouTube's streams as they are: download, then re-encode with ffmpeg.
        return ["-f", pick, "-S", res + ",vcodec:h264,acodec:aac", "--merge-output-format", "mkv",
                "--recode-video", "avi"]
    # mp4 (default): H.264 + AAC preferred at the chosen resolution (plays everywhere).
    return ["-f", pick, "-S", res + ",vcodec:h264,acodec:aac", "--merge-output-format", "mp4"]

COOKIE_BROWSERS = {"brave", "chrome", "chromium", "edge", "firefox", "opera", "vivaldi", "whale"}
CREATE_NO_WINDOW = 0x08000000

# In %TEMP%: always writable (Windows "Controlled folder access" can block writes under Documents).
LOG = os.path.join(os.environ.get("TEMP") or os.path.dirname(os.path.abspath(__file__)), "stashall-last-download.log")
_out_lock = threading.Lock()


def log(*parts):
    """Plain-text log of the most recent download (%TEMP%\\stashall-last-download.log), for troubleshooting."""
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(" ".join(str(p) for p in parts) + "\n")
    except OSError:
        pass
_current = {"proc": None, "cancelled": False}


# ---------------------------------------------------------------- messaging
def send(msg):
    data = json.dumps(msg).encode("utf-8")
    with _out_lock:
        sys.stdout.buffer.write(struct.pack("<I", len(data)))
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()


def read():
    raw = sys.stdin.buffer.read(4)
    if len(raw) < 4:
        return None
    (n,) = struct.unpack("<I", raw)
    return json.loads(sys.stdin.buffer.read(n).decode("utf-8"))


# ---------------------------------------------------------------- dialogs
def _tk_root():
    import tkinter

    root = tkinter.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    root.update()
    return root


def pick_folder(initial=None, title="Escolha a pasta de download"):
    from tkinter import filedialog

    root = _tk_root()
    path = filedialog.askdirectory(
        parent=root,
        title=title,
        initialdir=initial if initial and os.path.isdir(initial) else os.path.expanduser("~\\Downloads"),
        mustexist=True,
    )
    root.destroy()
    return os.path.normpath(path) if path else None


def pick_file(initial=None):
    from tkinter import filedialog

    root = _tk_root()
    path = filedialog.askopenfilename(
        parent=root,
        title="Escolha um arquivo cookies.txt",
        initialdir=os.path.dirname(initial) if initial else os.path.expanduser("~\\Downloads"),
        filetypes=[("Arquivo de cookies", "*.txt"), ("Todos os arquivos", "*.*")],
    )
    root.destroy()
    return os.path.normpath(path) if path else None


# ---------------------------------------------------------------- friendly errors
ERRORS = [
    # (pattern, message, needs_login)
    (r"Failed to decrypt with DPAPI|app.bound|AppBound", "Este navegador criptografa os cookies e o yt-dlp não consegue lê-los. Escolha Firefox ou um arquivo cookies.txt em Cookies de login.", False),
    (r"could not copy .*cookie database|cookie database is locked|database is locked", "Não foi possível ler os cookies desse navegador enquanto ele está aberto. Feche-o totalmente (veja a bandeja) ou escolha Firefox / um arquivo cookies.txt.", False),
    (r"could not find .* cookies database|no cookies found|failed to find .*profile", "Nenhum cookie encontrado para esse navegador. Ele está instalado e com login no YouTube?", False),
    (r"Private video", "Este vídeo é privado. Se a sua conta tem acesso, configure os Cookies de login.", True),
    (r"confirm your age|age.restricted|inappropriate for some users", "Vídeo com restrição de idade: precisa do seu login no YouTube. Configure os Cookies de login no popup.", True),
    (r"members.only|Join this channel|available to this channel's members", "Vídeo só para membros: precisa dos Cookies de login de uma conta que seja membro.", True),
    (r"not a bot|confirm you.re not a bot", "O YouTube pediu uma verificação anti-robô. Configure os Cookies de login ou atualize o yt-dlp.", True),
    (r"Sign in to|login required|account.*required", "Este vídeo exige login. Configure os Cookies de login no popup.", True),
    (r"live event will begin|Premieres in|This live stream recording is not available", "Esta transmissão ou estreia ainda não começou (ou não foi salva).", False),
    (r"Video unavailable|video is unavailable|This video has been removed|no longer available|not available in your country|Incomplete YouTube ID", "Vídeo indisponível: removido, bloqueado na sua região, ou o link está errado.", False),
    (r"Unsupported URL|is not a valid URL", "O yt-dlp não consegue baixar esse link.", False),
    (r"Requested format is not available", "Esse formato não está disponível para este vídeo. Tente outro formato ou atualize o yt-dlp.", False),
    (r"HTTP Error 403", "O YouTube recusou o download (403). Atualizar o yt-dlp costuma resolver.", False),
    (r"HTTP Error 429|Too Many Requests", "O YouTube está limitando seus downloads. Espere um pouco ou configure os Cookies de login.", False),
    (r"Errno 28|No space left", "O disco está cheio.", False),
    (r"Errno 13|Permission denied|being used by another process", "Não foi possível gravar o arquivo: sem permissão, ou o arquivo está aberto em outro programa.", False),
    (r"ffmpeg not found|ffprobe and ffmpeg not found|ffmpeg is not installed", "O ffmpeg não foi encontrado. Abra o Stacher uma vez para ele reinstalar, ou coloque o ffmpeg.exe na pasta tools do StashAll.", False),
    (r"timed out|getaddrinfo|Connection reset|ConnectionError|Network is unreachable|Temporary failure", "Problema de rede. Verifique a conexão e clique em Tentar de novo.", False),
    (r"Conversion failed|Error while (?:opening|initializing) encoder|recode", "A conversão para AVI falhou. Tente MKV ou MP4.", False),
    (r"download-sections|Invalid start time|Invalid end time", "Os tempos do trecho não são válidos para este vídeo.", False),
]


def explain(text):
    for pat, msg, auth in ERRORS:
        if re.search(pat, text, re.I):
            return msg, auth
    return "O download falhou.", False


# ---------------------------------------------------------------- yt-dlp
def _secs_label(s):
    s = int(float(s))
    h, rem = divmod(s, 3600)
    m, sec = divmod(rem, 60)
    return ("%dh%02dm%02ds" % (h, m, sec)) if h else ("%dm%02ds" % (m, sec))


def cookie_args(cookies):
    """yt-dlp options for the login cookies chosen in the popup ("Cookies de login"), or []."""
    if not cookies:
        return []
    src, path = cookies.get("source"), cookies.get("file")
    if src == "file" and path:
        return ["--cookies", path]
    if src in COOKIE_BROWSERS:
        return ["--cookies-from-browser", src]
    return []


def has_cookies(cookies):
    return bool(cookie_args(cookies or {}))


def build_args(msg, folder, tempdir, cookies):
    kind = msg.get("format", "video")
    if kind == "mp4":  # older extension versions
        kind = "video"
    container = msg.get("container") or "mp4"
    if container not in CONTAINERS:
        container = "mp4"
    quality = str(msg.get("quality") or "best")
    url = msg["url"]
    playlist = bool(msg.get("playlist"))
    section = msg.get("section")  # {"start": secs, "end": secs}

    # Videos carry YouTube's own quality label of the stream actually downloaded ("[1080p]",
    # "[720p60]"). It counts the SHORT side, like the resolution picker, so a vertical Short of
    # 360x640 is "[360p]" (its height would say 640). The same video in another resolution is a
    # different file, so "keep existing" only skips an identical download.
    # "& [{}]|" = the bracketed label only when YouTube gave one; otherwise nothing at all.
    res_tag = "%(requested_formats.0.format_note,format_note& [{}]|)s" if kind == "video" else ""
    audio_lang = clean_lang(msg.get("audioLang")) if kind == "video" else ""
    if audio_lang:
        # The language of the audio track really downloaded ("[pt-BR]"; "[en-US]" if the video had no such track),
        # so a dubbed copy never takes the place of the original.
        res_tag += "%(requested_formats.1.language& [{}]|)s"
    out_name = msg.get("outName")  # course lesson: "Course/NN - Module/NN - Lesson", already safe
    if out_name:
        # Course lessons: the label ("[720p]", the SHORT side of the picture) is worked out by
        # probe() before the download and passed in as text; if the probe failed, use the height.
        if kind != "video":
            res_tag = ""
        elif msg.get("resLabel"):
            res_tag = " [%s]" % msg["resLabel"].replace("%", "%%")
        else:
            res_tag = "%(height& [{}p]|)s"  # nothing at all if the height is unknown
        out = out_name.replace("%", "%%") + res_tag + ".%(ext)s"
    elif playlist:
        out = "%(playlist_title|Playlist)s/%(playlist_index|0)03d - %(title)s" + res_tag + ".%(ext)s"
    elif section:
        out = "%(title)s [trecho " + _secs_label(section["start"]) + "-" + _secs_label(section["end"]) + "]" + res_tag + ".%(ext)s"
    else:
        out = "%(title)s" + res_tag + ".%(ext)s"

    args = [
        YTDLP,
        "--encoding", "utf-8", "--newline", "--no-colors", "--no-simulate", "--progress",
        "--progress-template", "download:SQPROG %(progress._percent_str)s",
        "--print", "before_dl:SQITEM %(playlist_index|0)s/%(n_entries|0)s",
        "--print", "after_move:SQFILE %(filepath)s",
        "-P", folder,
        "-P", "temp:" + tempdir,
        "-o", out,
    ]
    args += ["--yes-playlist", "--ignore-errors"] if playlist else ["--no-playlist"]
    if FFMPEG:
        args[1:1] = ["--ffmpeg-location", FFMPEG]
    if DENO:
        args += ["--js-runtimes", "deno:" + DENO]
    if msg.get("referer"):
        # Course players only serve pages of their own site.
        args += ["--referer", msg["referer"]]
    if msg.get("duplicates") == "overwrite":
        args += ["--force-overwrites"]
    if section:
        args += ["--download-sections", "*%s-%s" % (section["start"], section["end"]), "--force-keyframes-at-cuts"]
    if kind == "video":
        va = video_args(container, quality, audio_lang)
        # Facebook lists its two ready-made files ("sd" and "hd", video + audio) WITHOUT their size,
        # so -S res:H can't rank them, and the "hd" one (720p) often won even with 360p chosen.
        # The DASH files do carry a size but often start at 720p. For 480p or less, ask for "sd"
        # first; the real size goes into the name after the download either way.
        if re.search(r"(^|\.)(facebook\.com|fb\.watch)/", re.sub(r"^https?://", "", url)) and quality.isdigit() and int(quality) <= 480:
            va[1] = "sd/" + va[1]
        args += va
        sub_lang = clean_lang(msg.get("subLang"))
        if msg.get("_subsOnly"):
            args += ["--skip-download"]
        if sub_lang:
            # Subtitle file next to the video, same name: "Title [pt-BR] [360p].en.srt".
            args += ["--write-subs"] + (["--write-auto-subs"] if msg.get("subAuto") else []) + \
                    ["--sub-langs", sub_lang, "--convert-subs", "srt"]
    elif kind == "mp3":
        args += ["-f", "ba/b", "-x", "--audio-format", "mp3", "--audio-quality", "0"]
    elif kind == "wav":
        args += ["-f", "ba/b", "-x", "--audio-format", "wav"]
    else:
        raise ValueError("unknown format " + kind)
    if cookies:
        src, path = cookies.get("source"), cookies.get("file")
        if src == "file" and path:
            args += ["--cookies", path]
        elif src in COOKIE_BROWSERS:
            args += ["--cookies-from-browser", src]
    args.append(url)
    return args


def kill_tree(proc):
    try:
        subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=CREATE_NO_WINDOW)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def run_once(msg, folder, tempdir, cookies, playlist):
    """Run yt-dlp once. Returns (ok, info dict)."""
    # On Windows yt-dlp writes to a pipe in the old ANSI code page (cp1252), so titles with
    # accents ("É") came back garbled and the file paths it printed didn't exist. Force UTF-8.
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1")
    args = build_args(msg, folder, tempdir, cookies)
    log("ARGS:", subprocess.list2cmdline(args))
    proc = subprocess.Popen(
        args,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
        creationflags=CREATE_NO_WINDOW, text=True, encoding="utf-8", errors="replace", env=env,
    )
    _current["proc"] = proc
    # Heartbeat: keeps Firefox's background page (and Chrome's service worker) awake during
    # long silent steps such as merging or re-encoding to AVI.
    stop_beat = threading.Event()

    def beat():
        while not stop_beat.wait(10):
            try:
                send({"type": "alive"})
            except Exception:
                return

    threading.Thread(target=beat, daemon=True).start()
    files, errors, tail, existed = [], [], [], []
    last_pct = -5.0
    item, total = msg.get("_item", 0), msg.get("_total", 0)  # set by a batch: lesson i of n
    for line in proc.stdout:
        line = line.rstrip()
        if not line:
            continue
        if not line.startswith("SQPROG"):
            log("  |", line)
        tail = (tail + [line])[-25:]
        if line.startswith("SQPROG"):
            m = re.search(r"([\d.]+)%", line)
            if m:
                pct = float(m.group(1))
                if abs(pct - last_pct) >= 2 or pct >= 100:
                    last_pct = pct
                    send({"type": "progress", "percent": pct, "item": item, "total": total,
                          "stage": "converting" if pct >= 100 else ""})
            continue
        if line.startswith("SQFILE "):
            files.append(line[7:].strip())
            continue
        if line.startswith("SQITEM "):
            m = re.match(r"SQITEM (\d+)/(\d+)", line)
            if m and not msg.get("_total"):
                item, total, last_pct = int(m.group(1)), int(m.group(2)), -5.0
                send({"type": "progress", "percent": 0, "item": item, "total": total})
            continue
        m = re.match(r"\[download\] (.+) has already been downloaded", line)
        if m:
            existed.append(m.group(1).strip())
            continue
        if line.startswith("ERROR"):
            errors.append(line)
    proc.wait()
    log("EXIT CODE:", proc.returncode)
    stop_beat.set()
    _current["proc"] = None
    text = "\n".join(errors) or "\n".join(tail[-6:])
    # A file that already existed is reported too (yt-dlp may also print it as SQFILE).
    for f in existed:
        if os.path.exists(f) and f not in files:
            files.append(f)
    files = list(dict.fromkeys(files))
    ok = proc.returncode == 0 or (playlist and files)
    return ok, {"files": files, "errors": errors, "text": text, "code": proc.returncode, "total": total,
                "existed": len(set(existed))}


def download(msg):
    _current["cancelled"] = False
    try:
        open(LOG, "w", encoding="utf-8").close()
    except OSError:
        pass
    log("MSG:", json.dumps({k: v for k, v in msg.items() if k != "cookies"}, ensure_ascii=False))
    sweep_old_temp()
    kind = msg.get("format", "video")
    playlist = bool(msg.get("playlist"))
    folder = msg.get("folder")
    if not folder:
        title = "Escolha onde salvar o %s" % ("áudio" if kind in ("mp3", "wav") else "vídeo")
        folder = pick_folder(msg.get("lastFolder"), title)
        if not folder:
            send({"type": "cancelled", "reason": "no-folder"})
            return
    try:
        os.makedirs(folder, exist_ok=True)
    except OSError as e:
        send({"type": "error", "error": "Não é possível usar essa pasta: %s" % e.strerror, "detail": str(e)})
        return
    send({"type": "started", "folder": folder})

    # "Save as a copy": download into a staging folder, then move out with " (2)", " (3)"… if needed.
    stage = os.path.join(folder, ".stashall-%d" % os.getpid()) if msg.get("duplicates") == "rename" else None
    run_folder = stage or folder
    tempdir = os.path.join(os.environ.get("TEMP", folder), "stashall-%d" % os.getpid())
    cookies = msg.get("cookies") or {}
    use_cookies_now = cookies.get("always") and cookies.get("source") not in (None, "", "none")
    try:
        ok, info = run_once(msg, run_folder, tempdir, cookies if use_cookies_now else None, playlist)
        if _current["cancelled"]:
            send({"type": "cancelled"})
            return
        friendly, needs_login = explain(info["text"])
        # Retry once with login cookies when the video needs sign-in.
        if not ok and needs_login and not use_cookies_now and cookies.get("source") not in (None, "", "none"):
            send({"type": "progress", "percent": 0, "stage": "retrying with login cookies"})
            ok, info = run_once(msg, run_folder, tempdir, cookies, playlist)
            if _current["cancelled"]:
                send({"type": "cancelled"})
                return
            friendly, needs_login = explain(info["text"])

        if ok:
            if stage:
                log("STAGE CONTENTS:", os.listdir(stage) if os.path.isdir(stage) else "(stage folder missing)")
            files = move_out(stage, folder) if stage else info["files"]
            log("FILES:", files, "| EXISTED:", info["existed"])
            last = files[-1] if files else None
            result = {"type": "done", "file": last, "name": os.path.basename(last) if last else None, "folder": folder,
                      "existed": info["existed"]}
            if playlist:
                result.update({
                    "folder": os.path.dirname(last) if last else folder,
                    "count": len(files),
                    "failed": len(info["errors"]),
                    "total": info["total"],
                })
            send(result)
        else:
            send({"type": "error", "error": friendly, "detail": info["text"][-1500:], "needsLogin": needs_login})
    finally:
        remove_dir(tempdir)
        if stage:
            remove_stage(stage)


# Windows forbids these in file names; a lesson title may contain them ("Live 01/12 (SEGUNDA)").
_BAD = str.maketrans({"<": "(", ">": ")", ":": " -", '"': "'", "/": "-", "\\": "-", "|": "-", "?": "", "*": ""})


def safe_name(text, limit=110):
    t = re.sub(r"\s+", " ", str(text or "").translate(_BAD)).strip().rstrip(". ")
    return (t[:limit].rstrip(". ") or "sem titulo")


def probe(msg, folder, tempdir, cookies=None):
    """Which stream would yt-dlp pick for this lesson? Returns (width, height, ext) or None.

    Simulates only (no download): the same arguments as the real run, so the same format choice.
    """
    args = build_args(msg, folder, tempdir, cookies)
    drop_pair = {"--progress-template", "--print"}
    clean, skip = [], False
    for a in args:
        if skip:
            skip = False
            continue
        if a in drop_pair:
            skip = True
            continue
        if a in ("--no-simulate", "--progress"):
            continue
        clean.append(a)
    clean[-1:-1] = ["--simulate", "--print", "SQDIM %(width)s|%(height)s|%(ext)s|%(requested_formats.1.language,language|)s"]
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1")
    log("PROBE start")
    # Same way as the real run: stdin closed (ours is the browser's pipe), the process registered
    # so Cancel can stop it, and the whole process tree killed on timeout (Stacher's yt-dlp.exe
    # runs as two processes, so killing only the outer one would leave us waiting forever).
    try:
        proc = subprocess.Popen(clean, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                creationflags=CREATE_NO_WINDOW, text=True, encoding="utf-8", errors="replace", env=env)
    except Exception as e:
        log("PROBE ERROR:", e)
        return None
    _current["proc"] = proc
    try:
        out, _ = proc.communicate(timeout=60)
    except subprocess.TimeoutExpired:
        kill_tree(proc)
        log("PROBE: timed out after 60 s; downloading without it")
        try:
            proc.communicate(timeout=5)
        except Exception:
            pass
        return None
    finally:
        _current["proc"] = None
    r = type("R", (), {"stdout": out or "", "stderr": ""})()
    m = re.search(r"SQDIM (\w+)\|(\w+)\|(\w+)\|([^\r\n|]*)", r.stdout or "")
    if not m:
        log("PROBE: no answer;", (r.stdout or "")[-300:], (r.stderr or "")[-300:])
        return None
    w, h, ext, lang = m.groups()
    msg["_lang"] = clean_lang(lang.strip()) if clean_lang(msg.get("audioLang")) else ""  # track really chosen
    to_int = lambda v: int(v) if v.isdigit() else None
    log("PROBE:", w, h, ext)
    return to_int(w), to_int(h), ext


SITE_LOG = os.path.join(os.path.dirname(LOG), "stashall-site-check.log")


# Names of the audio languages YouTube offers (code -> Portuguese name).
LANG_NAMES = {"pt": "Português", "en": "Inglês", "es": "Espanhol", "de": "Alemão", "fr": "Francês", "it": "Italiano",
              "ja": "Japonês", "ko": "Coreano", "zh": "Chinês", "ru": "Russo", "ar": "Árabe", "hi": "Hindi",
              "id": "Indonésio", "tr": "Turco", "nl": "Holandês", "pl": "Polonês", "vi": "Vietnamita", "th": "Tailandês",
              "uk": "Ucraniano", "sv": "Sueco", "fil": "Filipino", "bn": "Bengali", "ta": "Tâmil", "te": "Telugu",
              "ro": "Romeno", "cs": "Tcheco", "el": "Grego", "he": "Hebraico", "hu": "Húngaro", "da": "Dinamarquês",
              "fi": "Finlandês", "no": "Norueguês", "ms": "Malaio", "fa": "Persa"}
REGION_NAMES = {"BR": "Brasil", "PT": "Portugal", "US": "EUA", "GB": "Reino Unido", "DE": "Alemanha", "FR": "França",
                "ES": "Espanha", "MX": "México", "CA": "Canadá", "IN": "Índia", "JP": "Japão", "AR": "Argentina",
                "CN": "China", "TW": "Taiwan", "AU": "Austrália", "IT": "Itália", "RU": "Rússia", "KR": "Coreia"}


def lang_label(code):
    code = re.sub(r"-orig$", "", code)  # YouTube's automatic captions in the video's own language: "en-orig"
    parts = code.replace("_", "-").split("-")
    name = LANG_NAMES.get(parts[0].lower(), parts[0])
    region = REGION_NAMES.get(parts[1].upper(), parts[1]) if len(parts) > 1 else ""
    return "%s (%s)" % (name, region) if region else name


def audio_tracks(url, cookies=None):
    """Asks once without cookies; when YouTube wants a sign-in (anti-bot check, age), asks again
    with the "Cookies de login" chosen in the popup."""
    cookies = cookies or {}
    always = cookies.get("always") and has_cookies(cookies)
    res = _audio_tracks(url, cookies if always else None)
    if res.get("needsLogin") and not always and has_cookies(cookies):
        log("AUDIO TRACKS: needs sign-in, asking again with the login cookies")
        res = _audio_tracks(url, cookies)
    return res


def _audio_tracks(url, cookies=None):
    """Which audio languages does this video offer? (A dubbed YouTube video carries one track per language.)

    Reads the format list with yt-dlp (nothing is downloaded). Returns {"tracks": [{"lang": "pt-BR", "label":
    "Português (Brasil)", "original": False, "dubbed": True}], "subs": [manual subtitle codes], "error": ""}.
    """
    def done(tracks=None, subs=None, error="", out=""):
        try:
            with open(SITE_LOG, "w", encoding="utf-8") as f:
                f.write("AUDIO TRACKS: %s\nERROR: %s\n\n%s\n" % (url, error, (out or "")[-3000:]))
        except OSError:
            pass
        needs = bool(error) and explain(out or "")[1]
        return {"type": "audioTracks", "url": url, "tracks": tracks or [], "subs": subs or [], "error": error, "needsLogin": needs}

    if not YTDLP or not url:
        return done(error="yt-dlp não encontrado" if not YTDLP else "sem endereço")
    args = [YTDLP, "-J", "--no-playlist", "--no-warnings", "--skip-download", "--socket-timeout", "15", "--encoding", "utf-8"]
    if DENO:
        args += ["--js-runtimes", "deno:" + DENO]
    args += cookie_args(cookies)
    args.append(url)
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1")
    try:
        proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL,
                                creationflags=CREATE_NO_WINDOW, text=True, encoding="utf-8", errors="replace", env=env)
    except Exception as e:
        return done(error=str(e))
    try:
        out, err = proc.communicate(timeout=90)
    except subprocess.TimeoutExpired:
        kill_tree(proc)
        try:
            proc.communicate(timeout=5)
        except Exception:
            pass
        return done(error="tempo esgotado")
    try:
        info = json.loads(out)
    except Exception:
        return done(error="não consegui ler as faixas", out=(err or out))
    found = {}
    for f in info.get("formats") or []:
        lang = f.get("language")
        if not lang or f.get("vcodec") != "none" or f.get("acodec") in (None, "none"):
            continue
        t = found.setdefault(lang, {"lang": lang, "label": lang_label(lang), "original": False, "dubbed": False})
        note = (f.get("format_note") or "").lower()
        t["original"] = t["original"] or "original" in note
        t["dubbed"] = t["dubbed"] or "dubbed" in note
    tracks = sorted(found.values(), key=lambda t: (not t["original"], t["label"]))
    # Subtitles: the ones people made, plus the automatic caption in the video's own language ("xx-orig").
    subs = [{"lang": k, "label": lang_label(k), "auto": False}
            for k in sorted((info.get("subtitles") or {}).keys()) if k != "live_chat" and clean_lang(k)]
    subs += [{"lang": k, "label": lang_label(k) + " · automática", "auto": True}
             for k in sorted((info.get("automatic_captions") or {}).keys()) if k.endswith("-orig") and clean_lang(k)]
    return done(tracks, subs, "", "%d faixas: %s; %d legendas" % (len(tracks), ", ".join(t["lang"] for t in tracks), len(subs)))


def site_check(url):
    """Does yt-dlp know this site? Asks only for the extractor name (nothing is downloaded).

    Returns {"extractor": "Youtube"} for a site with its own extractor, "Generic" when yt-dlp
    would only search the page for a video, or "" when it can't get anything from the address.
    "error" is set when the check itself could not finish (timeout, yt-dlp missing): then the
    answer is unknown, not "no". The last check is written to %TEMP%\\stashall-site-check.log.
    """
    def done(extractor, error="", out=""):
        try:
            with open(SITE_LOG, "w", encoding="utf-8") as f:
                f.write("URL: %s\nEXTRACTOR: %s\nERROR: %s\n\n%s\n" % (url, extractor, error, (out or "")[-3000:]))
        except OSError:
            pass
        return {"type": "site", "extractor": extractor, "url": url, "error": error}

    if not YTDLP or not url:
        return done("", "yt-dlp não encontrado" if not YTDLP else "sem endereço")
    args = [YTDLP, "--simulate", "--no-playlist", "--playlist-items", "1", "--no-warnings",
            "--ignore-no-formats-error", "--socket-timeout", "15", "--encoding", "utf-8",
            "--print", "SQX %(extractor_key)s", url]
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1")
    try:
        proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                creationflags=CREATE_NO_WINDOW, text=True, encoding="utf-8", errors="replace", env=env)
    except Exception as e:
        return done("", str(e))
    try:
        out, _ = proc.communicate(timeout=60)
    except subprocess.TimeoutExpired:
        kill_tree(proc)
        try:
            proc.communicate(timeout=5)
        except Exception:
            pass
        return done("", "timeout")
    m = re.search(r"SQX (\S+)", out or "")
    if m and m.group(1) != "NA":
        return done(m.group(1), "", out)
    # yt-dlp answered, but with an error: "Unsupported URL" means it really doesn't know the
    # address; anything else (sign-in, network, a site change) leaves the question open.
    if re.search(r"Unsupported URL", out or "", re.I):
        return done("", "", out)
    return done("", "falhou", out)


def res_label(w, h):
    """"720p" from the picture size: the short side, like YouTube and the resolution picker."""
    sides = [v for v in (w, h) if v]
    return ("%dp" % min(sides)) if sides else None


SUB_LANGS = {"english": "en", "portuguese": "pt", "portugues": "pt", "spanish": "es", "espanol": "es",
             "french": "fr", "german": "de", "italian": "it", "chinese": "zh", "japanese": "ja"}


def save_subtitles(video_path, subtitles, referer=None):
    """Download the lesson's subtitles next to the video: "Aula [1080p].en.vtt" (players load it)."""
    base = os.path.splitext(video_path)[0]
    for sub in subtitles or []:
        src = sub.get("src")
        if not src:
            continue
        lang = (sub.get("lang") or sub.get("label") or "sub").lower()
        code = SUB_LANGS.get(lang, re.sub(r"[^a-z0-9-]", "", lang)[:12] or "sub")
        ext = os.path.splitext(src.split("?")[0])[1] or ".vtt"
        dest = "%s.%s%s" % (base, code, ext)
        if os.path.exists(dest):
            continue
        try:
            headers = {"User-Agent": "Mozilla/5.0 StashAll"}
            if referer:
                headers["Referer"] = referer
            with urllib.request.urlopen(urllib.request.Request(src, headers=headers), timeout=30) as r, open(dest, "wb") as f:
                f.write(r.read())
            log("SUBTITLE:", dest)
        except Exception as e:
            log("SUBTITLE FAILED:", src, e)


_att = {}


def save_chunk(msg):
    """One piece of a lesson attachment (base64). The first piece decides the destination:
    <folder>\\Course\\NN - Module\\Anexos\\name. Answers {"type":"saved"} when the file is complete,
    {"type":"saved","skip":true} when it already exists (the extension then stops sending)."""
    import base64
    aid = str(msg.get("id") or "")
    seq = int(msg.get("seq") or 0)
    if seq == 0:
        folder = msg.get("folder")
        if not folder:
            send({"type": "error", "error": "Defina uma Pasta fixa para salvar anexos."})
            return
        base, ext = os.path.splitext(str(msg.get("name") or "anexo"))
        ext = re.sub(r"[^A-Za-z0-9.]", "", ext)[:10]
        parts = [safe_name(msg.get("course"), 80) if msg.get("course") else None,
                 "%02d - %s" % (int(msg.get("moduleN") or 0), safe_name(msg.get("module"), 80)) if msg.get("module") else None,
                 "Anexos"]
        dest_dir = os.path.join(folder, *[p for p in parts if p])
        os.makedirs(dest_dir, exist_ok=True)
        dest = os.path.join(dest_dir, safe_name(base, 100) + ext)
        if os.path.exists(dest):
            if msg.get("duplicates", "keep") == "keep":
                log("EXISTS, kept (attachment):", dest)
                send({"type": "saved", "skip": True, "existed": True, "path": dest})
                return
            n = 2
            while os.path.exists(os.path.join(dest_dir, "%s (%d)%s" % (safe_name(base, 100), n, ext))):
                n += 1
            dest = os.path.join(dest_dir, "%s (%d)%s" % (safe_name(base, 100), n, ext))
        _att[aid] = dest
        open(dest + ".part", "wb").close()
    dest = _att.get(aid)
    if not dest:
        send({"type": "error", "error": "Anexo fora de ordem."})
        return
    with open(dest + ".part", "ab") as f:
        f.write(base64.b64decode(msg.get("data") or ""))
    if msg.get("last"):
        os.replace(dest + ".part", dest)
        _att.pop(aid, None)
        log("ATTACHMENT:", dest)
        send({"type": "saved", "path": dest})
    else:
        send({"type": "chunk-ok", "seq": seq})


def download_file(it, folder, parts, lesson, msg):
    """A document (PDF…) at a signed address: saved as "NN - Title.pdf" in the module folder.
    Returns (path, 1 if it already existed else 0)."""
    ext = re.sub(r"[^A-Za-z0-9.]", "", it.get("ext") or ".pdf")[:8] or ".pdf"
    if not ext.startswith("."):
        ext = "." + ext
    dest = os.path.join(folder, *parts[:-1], lesson + ext)
    keep = msg.get("duplicates", "keep") == "keep"
    if os.path.exists(dest):
        if keep:
            log("EXISTS, kept:", dest)
            return dest, 1
        n = 2
        while os.path.exists(os.path.join(folder, *parts[:-1], "%s (%d)%s" % (lesson, n, ext))):
            n += 1
        dest = os.path.join(folder, *parts[:-1], "%s (%d)%s" % (lesson, n, ext))
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    tmp = dest + ".part"
    headers = {"User-Agent": "Mozilla/5.0 StashAll"}
    try:
        with urllib.request.urlopen(urllib.request.Request(it["url"], headers=headers), timeout=60) as r, open(tmp, "wb") as f:
            while True:
                if _current["cancelled"]:
                    raise RuntimeError("cancelado")
                chunk = r.read(256 * 1024)
                if not chunk:
                    break
                f.write(chunk)
        os.replace(tmp, dest)
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass
    log("DOCUMENT:", dest)
    return dest, 0


def download_batch(msg):
    """Several lessons in a row. msg["items"] = [{url, course, module, moduleN, title, n}]."""
    _current["cancelled"] = False
    try:
        open(LOG, "w", encoding="utf-8").close()
    except OSError:
        pass
    items = msg.get("items") or []
    log("BATCH:", len(items), "items", json.dumps({k: v for k, v in msg.items() if k not in ("items", "cookies")}, ensure_ascii=False))
    sweep_old_temp()
    folder = msg.get("folder")
    if not folder:
        folder = pick_folder(msg.get("lastFolder"), "Escolha onde salvar as aulas")
        if not folder:
            send({"type": "cancelled", "reason": "no-folder"})
            return
    try:
        os.makedirs(folder, exist_ok=True)
    except OSError as e:
        send({"type": "error", "error": "Não é possível usar essa pasta: %s" % e.strerror, "detail": str(e)})
        return
    send({"type": "started", "folder": folder})

    stage = os.path.join(folder, ".stashall-%d" % os.getpid()) if msg.get("duplicates") == "rename" else None
    run_folder = stage or folder
    tempdir = os.path.join(os.environ.get("TEMP", folder), "stashall-%d" % os.getpid())
    cookies = msg.get("cookies") or {}
    use_cookies = bool(cookies.get("always")) and has_cookies(cookies)
    files, failures, existed, total = [], [], 0, len(items)
    top = None
    try:
        for i, it in enumerate(items, 1):
            if _current["cancelled"]:
                break
            # A loose video from "Vídeos nesta página" has no course: it goes right in the folder.
            course = safe_name(it.get("course"), 80) if it.get("course") else None
            # Platforms without modules (e.g. a Docebo course) save the lessons right in the course folder.
            module = "%02d - %s" % (int(it.get("moduleN") or 0), safe_name(it.get("module"), 80)) if it.get("module") else None
            if it.get("plain"):
                lesson = safe_name(it.get("title"))
            else:
                lesson = "%02d - %s" % (int(it.get("n") or i), safe_name(it.get("title")))
            parts = [p for p in (course, module, lesson) if p]
            top = os.path.join(folder, course) if course else folder
            if it.get("kind") == "file":
                # A document, not a video: no yt-dlp, just download the file.
                send({"type": "progress", "percent": 0, "item": i, "total": total, "current": it.get("title")})
                log("ITEM %d/%d (document):" % (i, total), it.get("title"))
                try:
                    path, was = download_file(it, folder, parts, lesson, msg)
                    files.append(path)
                    existed += was
                    send({"type": "progress", "percent": 100, "item": i, "total": total, "current": it.get("title")})
                except Exception as e:
                    if _current["cancelled"]:
                        break
                    failures.append({"title": it.get("title"), "error": "Não consegui baixar o documento: %s" % e})
                    log("FAILED document:", it.get("title"), "|", e)
                continue
            # Plan B: a page that yt-dlp can't read may still have its video caught on the network
            # (and the other way round). Each address is tried in turn until one works.
            urls = [it["url"]] + [u for u in (it.get("fallbacks") or []) if u and u != it["url"]]
            for attempt, url in enumerate(urls):
                if _current["cancelled"]:
                    break
                done_ok, info = attempt_item(msg, it, url, attempt, parts, lesson, folder, run_folder, stage,
                                             tempdir, cookies if use_cookies else None, i, total)
                if done_ok is False and not use_cookies and has_cookies(cookies) and explain(info["text"])[1]:
                    # YouTube asked for a sign-in (anti-bot check, age, members): try again with the
                    # login cookies, and keep them for the rest of the batch.
                    log("NEEDS SIGN-IN: retrying with the login cookies (%s)" % (cookies.get("source")))
                    send({"type": "progress", "percent": 0, "item": i, "total": total, "current": it.get("title"),
                          "stage": "retrying with login cookies"})
                    use_cookies = True
                    done_ok, info = attempt_item(msg, it, url, attempt, parts, lesson, folder, run_folder, stage,
                                                 tempdir, cookies, i, total)
                if done_ok is None:
                    break  # cancelled
                if done_ok:
                    files += info["files"]
                    existed += info["existed"]
                    break
                if attempt + 1 < len(urls):
                    log("PLAN B for:", it.get("title"), "->", urls[attempt + 1])
            else:
                friendly, _ = explain(info["text"])
                failures.append({"title": it.get("title"), "error": friendly})
                log("FAILED:", it.get("title"), "|", friendly)
        if _current["cancelled"]:
            send({"type": "cancelled", "count": len(files)})
            return
        log("BATCH DONE:", len(files), "files,", existed, "existed,", len(failures), "failed")
        # "count" = newly downloaded; lessons already on disk are reported apart as "existed".
        send({"type": "done", "batch": True, "folder": top or folder, "count": max(0, len(files) - existed), "existed": existed,
              "failed": len(failures), "failures": failures[:20], "total": total,
              "file": files[-1] if files else None})
    finally:
        remove_dir(tempdir)
        if stage:
            remove_stage(stage)


def _srt_time(t):
    h, m, rest = t.strip().split(":")
    sec, ms = rest.replace(".", ",").split(",")
    return ((int(h) * 60 + int(m)) * 60 + int(sec)) * 1000 + int(ms)


def clean_rolling_srt(path):
    """YouTube's automatic captions "roll": every cue repeats the previous line and a 10 ms cue repeats it again.
    Rewrites the .srt with one new line per cue, no repeats. Safe to run twice (a clean file stays as it is)."""
    try:
        with open(path, encoding="utf-8-sig") as f:
            raw = f.read().replace("\r\n", "\n")
        cues = []
        stamp = re.compile(r"^\s*(\d+:\d+:\d+[.,]\d+)\s*-->\s*(\d+:\d+:\d+[.,]\d+)")
        cur = None
        for line in raw.split("\n"):
            m = stamp.match(line)
            if m:
                cur = [_srt_time(m.group(1)), _srt_time(m.group(2)), []]
                cues.append(cur)
            elif cur is not None and line.strip() and not line.strip().isdigit():
                cur[2].append(line.strip())
            elif cur is not None and line.strip().isdigit() and cur[2]:
                pass  # the cue number of the next block
        cues = [tuple(c) for c in cues]
        out = []
        for a, b, text in cues:
            if b - a <= 50 or not text:  # the 10 ms "echo" cues
                continue
            line = text[-1]  # the newest line is the last one
            if out and out[-1][2] == line:
                out[-1] = (out[-1][0], b, line)
                continue
            out.append((a, b, line))
        if not out:
            return

        def fmt(ms):
            return "%02d:%02d:%02d,%03d" % (ms // 3600000, ms // 60000 % 60, ms // 1000 % 60, ms % 1000)

        with open(path, "w", encoding="utf-8", newline="\n") as f:
            for i, (a, b, line) in enumerate(out, 1):
                f.write("%d\n%s --> %s\n%s\n\n" % (i, fmt(a), fmt(b), line))
        log("SRT cleaned:", path, len(cues), "->", len(out), "cues")
    except Exception as e:
        log("SRT clean failed:", path, e)


def clean_subs_of(video_path):
    import glob
    base = os.path.splitext(video_path)[0]
    for f in glob.glob(glob.escape(base) + ".*.srt"):
        clean_rolling_srt(f)


def attempt_item(msg, it, url, attempt, parts, lesson, folder, run_folder, stage, tempdir, cookies, i, total):
    """One try at one lesson from one address. Returns (True, {files, existed}), (False, {text})
    or (None, None) when cancelled."""
    one = dict(msg, url=url, outName="/".join(parts),
               format="video", playlist=False, _item=i, _total=total)
    one.pop("items", None)
    current = it.get("title") if attempt == 0 else "%s (plano B)" % it.get("title")
    send({"type": "progress", "percent": 0, "item": i, "total": total, "current": current})
    log("ITEM %d/%d:" % (i, total), it.get("title"), url, "(plan B)" if attempt else "")
    dims = probe(one, run_folder, tempdir, cookies)
    if clean_lang(one.get("audioLang")) and one.get("_lang"):
        # A dubbed copy gets the language in its name, so it never replaces (or is skipped as) the original.
        tag = " [%s]" % one["_lang"]
        parts = list(parts[:-1]) + [parts[-1] + tag]
        lesson = lesson + tag
        one["outName"] = "/".join(parts)
    if dims:
        label = res_label(dims[0], dims[1])
        if label:
            one["resLabel"] = label
        ext = "avi" if one.get("container") == "avi" else dims[2]
        final = os.path.join(folder, *parts[:-1], "%s%s.%s" % (lesson, " [%s]" % label if label else "", ext))
        if msg.get("duplicates", "keep") == "keep" and os.path.exists(final):
            log("EXISTS, kept:", final)
            if clean_lang(one.get("subLang")):
                # The video is already there, but the subtitle was asked for now: fetch only the subtitle.
                one["_subsOnly"] = True
                run_once(one, folder, tempdir, cookies, False)
                if one.get("subAuto"):
                    clean_subs_of(final)
            save_subtitles(final, it.get("subtitles"), msg.get("referer"))
            return True, {"files": [final], "existed": 1}
    if _current["cancelled"]:
        return None, None
    ok, info = run_once(one, run_folder, tempdir, cookies, False)
    if _current["cancelled"]:
        return None, None
    if ok:
        existed = info["existed"]
        if not one.get("resLabel") and info["files"]:
            # The site didn't say the size beforehand (a direct .mp4, some Facebook formats):
            # read it from the downloaded file and put it in the name now.
            labelled, dup = [], 0
            for f in info["files"]:
                nf, was_dup = add_res_label(f, msg.get("duplicates", "keep"), bool(stage))
                labelled.append(nf)
                dup += was_dup
            info["files"], existed = labelled, existed + dup
        # Subtitles go next to the video under its FINAL name ("Aula [1080p] (2).en.vtt").
        got = move_out(stage, folder) if stage else info["files"]
        if got and one.get("subAuto") and clean_lang(one.get("subLang")):
            clean_subs_of(got[-1])
        if got:
            save_subtitles(got[-1], it.get("subtitles"), msg.get("referer"))
        return True, {"files": got, "existed": existed}
    return False, info


def media_dims(path):
    """(width, height) of the first video stream of a file, read by ffmpeg; None if unknown."""
    if not FFMPEG or not os.path.isfile(path):
        return None
    try:
        r = subprocess.run([FFMPEG, "-hide_banner", "-i", path], capture_output=True, text=True,
                           encoding="utf-8", errors="replace", stdin=subprocess.DEVNULL,
                           creationflags=CREATE_NO_WINDOW, timeout=30)
    except Exception:
        return None
    m = re.search(r"Stream #[^\n]*Video:[^\n]*?(\d{2,5})x(\d{2,5})", r.stderr or "")
    return (int(m.group(1)), int(m.group(2))) if m else None


def add_res_label(path, duplicates, staged):
    """Rename "Name.mp4" to "Name [360p].mp4" using the file's real size.
    Returns (new path, 1 if an identical name already existed and was kept, else 0)."""
    if re.search(r" \[\d+p\d*\]\.\w+$", os.path.basename(path)):
        return path, 0
    dims = media_dims(path)
    label = res_label(*dims) if dims else None
    if not label:
        return path, 0
    base, ext = os.path.splitext(path)
    target = "%s [%s]%s" % (base, label, ext)
    try:
        if os.path.exists(target):
            if staged:  # "save as copy": move_out() picks "(2)" when it leaves the stage folder
                target = unique_path(target)
            elif duplicates == "overwrite":
                os.replace(path, target)
                log("LABELLED (overwrote):", target)
                return target, 0
            else:  # keep the file that was already there
                os.remove(path)
                log("EXISTS, kept:", target)
                return target, 1
        os.rename(path, target)
        log("LABELLED:", target)
        return target, 0
    except OSError as e:
        log("LABEL FAILED:", path, e)
        return path, 0


def unique_path(p):
    """p, or "name (2).ext", "name (3).ext"… if p is taken."""
    if not os.path.exists(p):
        return p
    base, ext = os.path.splitext(p)
    n = 2
    while os.path.exists("%s (%d)%s" % (base, n, ext)):
        n += 1
    return "%s (%d)%s" % (base, n, ext)


def stage_files(stage):
    """Finished files in the staging folder (yt-dlp's .part/.ytdl leftovers excluded)."""
    found = []
    for root, _, names in os.walk(stage):
        for n in names:
            if not n.endswith((".part", ".ytdl", ".temp")):
                found.append(os.path.join(root, n))
    return sorted(found)


def move_out(stage, folder):
    """Move everything yt-dlp finished in the staging folder into the real one, never overwriting.

    Works from what is on disk, not from the paths yt-dlp printed, so odd characters in a
    title can't make a file get lost.
    """
    out = []
    for f in stage_files(stage):
        rel = os.path.relpath(f, stage)
        dest = unique_path(os.path.join(folder, rel))
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        shutil.move(f, dest)
        out.append(dest)
    return out


def remove_stage(stage):
    """Delete the staging folder only if no finished file is left in it."""
    if not os.path.isdir(stage):
        return
    if stage_files(stage):
        return  # something couldn't be moved: leave it for the user rather than delete a video
    remove_dir(stage)


def remove_dir(path):
    import time
    for _ in range(10):  # ffmpeg can hold files for a moment after a cancel
        shutil.rmtree(path, ignore_errors=True)
        if not os.path.exists(path):
            return
        time.sleep(0.5)


def sweep_old_temp():
    import time
    base = os.environ.get("TEMP")
    if not base:
        return
    try:
        for name in os.listdir(base):
            p = os.path.join(base, name)
            if name.startswith("stashall-") and os.path.isdir(p) and time.time() - os.path.getmtime(p) > 6 * 3600:
                shutil.rmtree(p, ignore_errors=True)
    except OSError:
        pass


# ---------------------------------------------------------------- yt-dlp updates
def _ver_tuple(v):
    return tuple(int(x) for x in re.findall(r"\d+", v or ""))


def ytdlp_status():
    if not YTDLP:
        return {"type": "ytdlp", "current": None, "latest": None, "channel": None, "checkError": "yt-dlp not found"}
    cur = subprocess.run([YTDLP, "--version"], capture_output=True, text=True,
                         creationflags=CREATE_NO_WINDOW, timeout=60).stdout.strip()
    nightly = bool(re.match(r"^\d{4}\.\d{2}\.\d{2}\.\d+$", cur))
    repo = "yt-dlp/yt-dlp-nightly-builds" if nightly else "yt-dlp/yt-dlp"
    latest = None
    try:
        req = urllib.request.Request(
            "https://api.github.com/repos/%s/releases/latest" % repo,
            headers={"User-Agent": "StashAll", "Accept": "application/vnd.github+json"},
        )
        with urllib.request.urlopen(req, timeout=15) as r:
            latest = json.load(r).get("tag_name")
    except Exception as e:
        return {"type": "ytdlp", "current": cur, "channel": "nightly" if nightly else "stable", "latest": None, "checkError": str(e)}
    return {
        "type": "ytdlp", "current": cur, "latest": latest, "channel": "nightly" if nightly else "stable",
        "updateAvailable": bool(latest) and _ver_tuple(latest) > _ver_tuple(cur),
    }


def ytdlp_update():
    r = subprocess.run([YTDLP, "-U"], capture_output=True, text=True, creationflags=CREATE_NO_WINDOW, timeout=300)
    out = (r.stdout + r.stderr).strip()
    st = ytdlp_status()
    st["type"] = "ytdlpUpdated"
    st["ok"] = r.returncode == 0
    st["log"] = out[-800:]
    return st


# ---------------------------------------------------------------- main loop
def main():
    worker = None
    while True:
        msg = read()
        if msg is None:
            # Browser closed the port: stop any running download.
            if _current["proc"]:
                _current["cancelled"] = True
                kill_tree(_current["proc"])
            if worker:
                worker.join(timeout=10)
            return
        action = msg.get("action")
        try:
            if action == "ping":
                send({"type": "pong", "ytdlp": bool(YTDLP), "ffmpeg": bool(FFMPEG), "deno": bool(DENO), "from": TOOLS_FROM})
            elif action == "pickFolder":
                send({"type": "folder", "folder": pick_folder(msg.get("initial"), msg.get("title") or "Escolha a pasta de download")})
            elif action == "pickFile":
                send({"type": "file", "file": pick_file(msg.get("initial"))})
            elif action == "reveal":
                path = msg.get("path")
                if path and os.path.exists(path):
                    subprocess.Popen(["explorer", "/select,", path])
                elif msg.get("folder") and os.path.isdir(msg["folder"]):
                    os.startfile(msg["folder"])
                send({"type": "ok"})
            elif action == "open":
                path = msg.get("path")
                if path and os.path.exists(path):
                    os.startfile(path)
                    send({"type": "ok"})
                else:
                    send({"type": "error", "error": "Esse arquivo não existe mais."})
            elif action == "ytdlpStatus":
                send(ytdlp_status())
            elif action == "siteCheck":
                send(site_check(msg.get("url")))
            elif action == "audioTracks":
                send(audio_tracks(msg.get("url"), msg.get("cookies")))
            elif action == "ytdlpUpdate":
                send(ytdlp_update())
            elif action == "download":
                worker = threading.Thread(target=_safe_download, args=(msg,), daemon=True)
                worker.start()
            elif action == "batch":
                worker = threading.Thread(target=_safe_download, args=(msg, download_batch), daemon=True)
                worker.start()
            elif action == "saveChunk":
                save_chunk(msg)
            elif action == "cancel":
                _current["cancelled"] = True
                if _current["proc"]:
                    kill_tree(_current["proc"])
                else:
                    send({"type": "cancelled"})
            else:
                send({"type": "error", "error": "unknown action"})
        except Exception as e:  # report instead of dying silently
            send({"type": "error", "error": "%s: %s" % (type(e).__name__, e)})


def _safe_download(msg, fn=None):
    try:
        (fn or download)(msg)
    except Exception as e:
        send({"type": "error", "error": "Erro no helper: %s" % e, "detail": repr(e)})


if __name__ == "__main__":
    main()
