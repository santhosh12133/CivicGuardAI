"""Downloads the four small networks used for hiding faces and number plates.

From OpenCV's model zoo (MIT and Apache 2.0), a fixed version, checked against
the sums below. Run once when the image is built: python get_models.py [folder]
"""

import hashlib
import sys
import time
import urllib.request
from pathlib import Path

BASE = "https://media.githubusercontent.com/media/opencv/opencv_zoo/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/"
FILES = {
    "face_detection_yunet/face_detection_yunet_2023mar.onnx": "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
    "object_detection_nanodet/object_detection_nanodet_2022nov.onnx": "4b82da9944b88577175ee23a459dce2e26e6e4be573def65b1055dc2d9720186",
    "text_detection_ppocr/text_detection_en_ppocrv3_2023may.onnx": "03f550c6b406fda8bf54bd8327815f6c7e2edd98cea02348c93d879254366587",
    "text_recognition_crnn/text_recognition_CRNN_EN_2023feb_fp16.onnx": "e785f79aeb817e1600b18fad5e740bddc281a9eb053d648f163af335a32d59d0",
}


def main(folder):
    folder.mkdir(parents=True, exist_ok=True)
    for name, wanted in FILES.items():
        target = folder / Path(name).name
        if target.exists() and hashlib.sha256(target.read_bytes()).hexdigest() == wanted:
            continue
        for attempt in range(4):
            try:
                with urllib.request.urlopen(BASE + name, timeout=60) as reply:
                    data = reply.read()
                break
            except OSError as error:
                if attempt == 3:
                    raise SystemExit(f"Could not download {name}: {error}")
                time.sleep(5 * (attempt + 1))
        if hashlib.sha256(data).hexdigest() != wanted:
            raise SystemExit(f"{name} is not the file that was expected.")
        target.write_bytes(data)
        print(f"{target.name}: {len(data) // 1024} KB")


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / "models")
