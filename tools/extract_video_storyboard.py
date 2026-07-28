from __future__ import annotations

import argparse
import ctypes
import os
import threading
import time
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


VLC_DIR = Path(r"C:\Program Files\VideoLAN\VLC")


class VLCFrameGrabber:
    def __init__(self, width: int = 854, height: int = 480) -> None:
        os.add_dll_directory(str(VLC_DIR))
        os.environ["VLC_PLUGIN_PATH"] = str(VLC_DIR / "plugins")
        self.lib = ctypes.CDLL(str(VLC_DIR / "libvlc.dll"))
        self.width = width
        self.height = height
        self.pitch = width * 4
        self.buffer = (ctypes.c_ubyte * (self.pitch * height))()
        self.frame_ready = threading.Event()
        self.capture_requested = False
        self.latest_frame: bytes | None = None
        self._configure_api()
        self._configure_callbacks()

        args = [
            b"--no-audio",
            b"--no-video-title-show",
            b"--no-osd",
            b"--quiet",
            b"--ignore-config",
        ]
        argv = (ctypes.c_char_p * len(args))(*args)
        self.instance = self.lib.libvlc_new(len(args), argv)
        if not self.instance:
            raise RuntimeError("Unable to initialize libVLC")

    def _configure_api(self) -> None:
        lib = self.lib
        lib.libvlc_new.argtypes = [ctypes.c_int, ctypes.POINTER(ctypes.c_char_p)]
        lib.libvlc_new.restype = ctypes.c_void_p
        lib.libvlc_release.argtypes = [ctypes.c_void_p]
        lib.libvlc_media_new_path.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
        lib.libvlc_media_new_path.restype = ctypes.c_void_p
        lib.libvlc_media_release.argtypes = [ctypes.c_void_p]
        lib.libvlc_media_player_new_from_media.argtypes = [ctypes.c_void_p]
        lib.libvlc_media_player_new_from_media.restype = ctypes.c_void_p
        lib.libvlc_media_player_release.argtypes = [ctypes.c_void_p]
        lib.libvlc_media_player_play.argtypes = [ctypes.c_void_p]
        lib.libvlc_media_player_play.restype = ctypes.c_int
        lib.libvlc_media_player_stop.argtypes = [ctypes.c_void_p]
        lib.libvlc_media_player_get_length.argtypes = [ctypes.c_void_p]
        lib.libvlc_media_player_get_length.restype = ctypes.c_longlong
        lib.libvlc_media_player_get_time.argtypes = [ctypes.c_void_p]
        lib.libvlc_media_player_get_time.restype = ctypes.c_longlong
        lib.libvlc_media_player_set_time.argtypes = [ctypes.c_void_p, ctypes.c_longlong]
        lib.libvlc_media_player_set_time.restype = ctypes.c_int
        lib.libvlc_video_set_callbacks.argtypes = [
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_void_p,
        ]
        lib.libvlc_video_set_format.argtypes = [
            ctypes.c_void_p,
            ctypes.c_char_p,
            ctypes.c_uint,
            ctypes.c_uint,
            ctypes.c_uint,
        ]

    def _configure_callbacks(self) -> None:
        lock_type = ctypes.CFUNCTYPE(
            ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)
        )
        unlock_type = ctypes.CFUNCTYPE(
            None, ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)
        )
        display_type = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_void_p)

        def lock_callback(_opaque: int, planes: ctypes.Array) -> None:
            planes[0] = ctypes.cast(self.buffer, ctypes.c_void_p)
            return None

        def unlock_callback(
            _opaque: int, _picture: int, _planes: ctypes.Array
        ) -> None:
            return None

        def display_callback(_opaque: int, _picture: int) -> None:
            if self.capture_requested:
                self.latest_frame = bytes(self.buffer)
                self.capture_requested = False
                self.frame_ready.set()

        self.lock_callback = lock_type(lock_callback)
        self.unlock_callback = unlock_type(unlock_callback)
        self.display_callback = display_type(display_callback)

    def capture(self, video_path: Path, timestamps: list[float]) -> list[Image.Image]:
        media = self.lib.libvlc_media_new_path(
            self.instance, os.fsencode(video_path.resolve())
        )
        if not media:
            raise RuntimeError(f"Unable to open {video_path}")
        player = self.lib.libvlc_media_player_new_from_media(media)
        self.lib.libvlc_video_set_callbacks(
            player,
            self.lock_callback,
            self.unlock_callback,
            self.display_callback,
            None,
        )
        self.lib.libvlc_video_set_format(
            player, b"RV32", self.width, self.height, self.pitch
        )
        if self.lib.libvlc_media_player_play(player) != 0:
            raise RuntimeError(f"Unable to play {video_path}")

        deadline = time.monotonic() + 20
        while self.lib.libvlc_media_player_get_length(player) <= 0:
            if time.monotonic() > deadline:
                raise RuntimeError(f"Timed out loading {video_path}")
            time.sleep(0.1)

        images: list[Image.Image] = []
        for timestamp in timestamps:
            target_ms = int(timestamp * 1000)
            self.lib.libvlc_media_player_set_time(player, target_ms)
            deadline = time.monotonic() + 20
            while abs(self.lib.libvlc_media_player_get_time(player) - target_ms) > 1500:
                if time.monotonic() > deadline:
                    break
                time.sleep(0.05)

            self.latest_frame = None
            self.frame_ready.clear()
            self.capture_requested = True
            if not self.frame_ready.wait(10):
                raise RuntimeError(
                    f"Timed out capturing {video_path} at {timestamp:.1f}s"
                )
            image = Image.frombuffer(
                "RGB",
                (self.width, self.height),
                self.latest_frame,
                "raw",
                "BGRX",
                0,
                1,
            ).copy()
            images.append(image)

        self.lib.libvlc_media_player_stop(player)
        self.lib.libvlc_media_player_release(player)
        self.lib.libvlc_media_release(media)
        return images

    def close(self) -> None:
        self.lib.libvlc_release(self.instance)


def timestamp_label(seconds: float) -> str:
    total = int(seconds)
    return f"{total // 60:02d}:{total % 60:02d}"


def create_storyboard(
    video_path: Path,
    output_path: Path,
    duration_seconds: int,
    sample_count: int,
    timestamps: list[float] | None = None,
) -> None:
    if timestamps is None:
        timestamps = [
            round(duration_seconds * index / (sample_count + 1), 3)
            for index in range(1, sample_count + 1)
        ]
    grabber = VLCFrameGrabber()
    try:
        frames = grabber.capture(video_path, timestamps)
    finally:
        grabber.close()

    columns = 3
    rows = (len(frames) + columns - 1) // columns
    cell_width = grabber.width
    label_height = 36
    cell_height = grabber.height + label_height
    sheet = Image.new("RGB", (columns * cell_width, rows * cell_height), "white")
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.load_default(size=24)
    for index, (frame, timestamp) in enumerate(zip(frames, timestamps)):
        x = (index % columns) * cell_width
        y = (index // columns) * cell_height
        sheet.paste(frame, (x, y))
        draw.rectangle((x, y + grabber.height, x + cell_width, y + cell_height), fill="black")
        draw.text(
            (x + 12, y + grabber.height + 5),
            timestamp_label(timestamp),
            fill="white",
            font=font,
        )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(output_path, quality=90)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("video", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("duration", type=int)
    parser.add_argument("--samples", type=int, default=12)
    parser.add_argument(
        "--timestamps",
        type=float,
        nargs="+",
        help="Explicit capture times in seconds (overrides --samples).",
    )
    args = parser.parse_args()
    create_storyboard(
        args.video,
        args.output,
        args.duration,
        args.samples,
        timestamps=args.timestamps,
    )


if __name__ == "__main__":
    main()
