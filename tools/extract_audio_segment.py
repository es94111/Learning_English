from __future__ import annotations

import argparse
import ctypes
import os
import time
from pathlib import Path


VLC_DIR = Path(r"C:\Program Files\VideoLAN\VLC")


def configure_api(lib: ctypes.CDLL) -> None:
    lib.libvlc_new.argtypes = [ctypes.c_int, ctypes.POINTER(ctypes.c_char_p)]
    lib.libvlc_new.restype = ctypes.c_void_p
    lib.libvlc_release.argtypes = [ctypes.c_void_p]
    lib.libvlc_media_new_path.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
    lib.libvlc_media_new_path.restype = ctypes.c_void_p
    lib.libvlc_media_add_option.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
    lib.libvlc_media_release.argtypes = [ctypes.c_void_p]
    lib.libvlc_media_player_new_from_media.argtypes = [ctypes.c_void_p]
    lib.libvlc_media_player_new_from_media.restype = ctypes.c_void_p
    lib.libvlc_media_player_play.argtypes = [ctypes.c_void_p]
    lib.libvlc_media_player_play.restype = ctypes.c_int
    lib.libvlc_media_player_get_state.argtypes = [ctypes.c_void_p]
    lib.libvlc_media_player_get_state.restype = ctypes.c_int
    lib.libvlc_media_player_stop.argtypes = [ctypes.c_void_p]
    lib.libvlc_media_player_release.argtypes = [ctypes.c_void_p]


def extract_audio(
    video_path: Path, output_path: Path, start_seconds: float, duration_seconds: float
) -> None:
    os.add_dll_directory(str(VLC_DIR))
    os.environ["VLC_PLUGIN_PATH"] = str(VLC_DIR / "plugins")
    lib = ctypes.CDLL(str(VLC_DIR / "libvlc.dll"))
    configure_api(lib)

    args = [b"--no-video", b"--quiet", b"--ignore-config"]
    argv = (ctypes.c_char_p * len(args))(*args)
    instance = lib.libvlc_new(len(args), argv)
    media = lib.libvlc_media_new_path(instance, os.fsencode(video_path.resolve()))
    output_path.parent.mkdir(parents=True, exist_ok=True)
    destination = str(output_path.resolve()).replace("\\", "/")
    options = [
        f":start-time={start_seconds}",
        f":run-time={duration_seconds}",
        (
            ":sout=#transcode{acodec=s16l,channels=1,samplerate=16000}:"
            f"std{{access=file,mux=wav,dst='{destination}'}}"
        ),
        ":sout-keep",
    ]
    for option in options:
        lib.libvlc_media_add_option(media, option.encode("utf-8"))

    player = lib.libvlc_media_player_new_from_media(media)
    if lib.libvlc_media_player_play(player) != 0:
        raise RuntimeError("Unable to begin audio extraction")
    deadline = time.monotonic() + max(60, duration_seconds * 2)
    while True:
        state = lib.libvlc_media_player_get_state(player)
        if state in (6, 7):
            break
        if time.monotonic() > deadline:
            raise RuntimeError("Timed out extracting audio")
        time.sleep(0.1)

    lib.libvlc_media_player_stop(player)
    lib.libvlc_media_player_release(player)
    lib.libvlc_media_release(media)
    lib.libvlc_release(instance)
    if not output_path.exists() or output_path.stat().st_size == 0:
        raise RuntimeError("Audio extraction produced no output")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("video", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--start", type=float, default=0)
    parser.add_argument("--duration", type=float, default=60)
    args = parser.parse_args()
    extract_audio(args.video, args.output, args.start, args.duration)


if __name__ == "__main__":
    main()
