"""Hiding faces and number plates, and comparing two photos of one place."""

import os
import re
import threading
from pathlib import Path

import cv2
import numpy as np

MODELS = Path(os.environ.get("MODELS_DIR", Path(__file__).parent.parent / "models"))
FACE = "face_detection_yunet_2023mar.onnx"
OBJECTS = "object_detection_nanodet_2022nov.onnx"
TEXT = "text_detection_en_ppocrv3_2023may.onnx"
READER = "text_recognition_CRNN_EN_2023feb_fp16.onnx"

MAX_PIXELS = 60_000_000
FULL_PX = 2048

cv2.setNumThreads(2)


class NotAPhoto(ValueError):
    pass


def decode(data):
    # The header first: a small file can unpack to gigabytes.
    image = None
    if data:
        try:
            image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        except cv2.error:
            image = None
    if image is None or min(image.shape[:2]) < 16 or image.shape[0] * image.shape[1] > MAX_PIXELS:
        raise NotAPhoto("The file is not a photo that can be read.")
    return image


def _fit(image, longest):
    scale = min(1.0, longest / max(image.shape[:2]))
    if scale == 1.0:
        return image, 1.0
    return cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA), scale


def _scaled(image, longest):
    scale = longest / max(image.shape[:2])
    return cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC)


# ---------------------------------------------------------------- finding

VEHICLES = {2, 3, 5, 7}  # car, motorcycle, bus, truck in COCO
_STRIDES = (8, 16, 32)
_SIDE = 416


class Finder:
    """Loads the models once. OpenCV networks are not safe to share, hence the lock."""

    def __init__(self, folder=MODELS):
        self.lock = threading.Lock()
        self.faces = cv2.FaceDetectorYN.create(str(folder / FACE), "", (320, 320), 0.5, 0.3, 500)
        self.objects = cv2.dnn.readNet(str(folder / OBJECTS))
        self.text = cv2.dnn_TextDetectionModel_DB(str(folder / TEXT))
        self.text.setBinaryThreshold(0.3).setPolygonThreshold(0.4).setMaxCandidates(300).setUnclipRatio(2.0)
        self.reader = cv2.dnn.readNet(str(folder / READER))
        self.points = []
        for stride in _STRIDES:
            n = int(np.ceil(_SIDE / stride))
            ys, xs = np.mgrid[:n, :n]
            self.points.append(np.column_stack([xs.ravel(), ys.ravel()]) * stride + 0.5 * (stride - 1))

    # -- faces

    def find_faces(self, image):
        found = []
        for longest in (1600, 480):  # far and close faces
            small, scale = _fit(image, longest)
            self.faces.setInputSize((small.shape[1], small.shape[0]))
            _, rows = self.faces.detect(small)
            for row in rows if rows is not None else []:
                x, y, w, h = row[:4] / scale
                found.append((x, y, x + w, y + h))
        return found

    # -- vehicles

    def _objects(self, image, wanted, least):
        h, w = image.shape[:2]
        scale = _SIDE / max(h, w)
        small = cv2.resize(image, (max(1, round(w * scale)), max(1, round(h * scale))), interpolation=cv2.INTER_AREA)
        canvas = np.zeros((_SIDE, _SIDE, 3), np.uint8)
        top, left = (_SIDE - small.shape[0]) // 2, (_SIDE - small.shape[1]) // 2
        canvas[top:top + small.shape[0], left:left + small.shape[1]] = small
        blob = (cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB).astype(np.float32) - (103.53, 116.28, 123.675)) / (57.375, 57.12, 58.395)
        self.objects.setInput(cv2.dnn.blobFromImage(blob.astype(np.float32)))
        outs = self.objects.forward(["792", "814", "836", "795", "817", "839"])
        boxes, scores = [], []
        for stride, points, scores_, raw in zip(_STRIDES, self.points, outs[:3], outs[3:]):
            classes = scores_.reshape(-1, 80)[:, sorted(wanted)].max(axis=1)
            keep = classes >= least
            if not keep.any():
                continue
            bins = raw.reshape(-1, 4, 8)[keep]
            bins = np.exp(bins - bins.max(axis=2, keepdims=True))
            sides = (bins / bins.sum(axis=2, keepdims=True) @ np.arange(8)) * stride
            centre = points[keep]
            corners = np.column_stack([centre - sides[:, :2], centre + sides[:, 2:]])
            corners = (corners - (left, top, left, top)) / scale
            boxes.append(corners)
            scores.append(classes[keep])
        if not boxes:
            return []
        boxes, scores = np.vstack(boxes), np.concatenate(scores)
        chosen = cv2.dnn.NMSBoxes([(float(a), float(b), float(c - a), float(d - b)) for a, b, c, d in boxes], scores.tolist(), least, 0.6)
        return [tuple(boxes[k]) for k in np.asarray(chosen).ravel()]

    def find_vehicles(self, image, least=0.35):
        """Looks at the whole photo and at four overlapping parts, for vehicles far away."""
        h, w = image.shape[:2]
        found = self._objects(image, VEHICLES, least)
        if max(h, w) >= 800:
            for top in (0, int(h * 0.4)):
                for left in (0, int(w * 0.4)):
                    part = image[top:top + int(h * 0.6), left:left + int(w * 0.6)]
                    found += [(a + left, b + top, c + left, d + top) for a, b, c, d in self._objects(part, VEHICLES, least)]
        return found

    # -- writing

    def find_text(self, image):
        """Four-cornered outlines of writing."""
        found = []
        for longest in (1600, 736):
            small, scale = _fit(image, longest)
            h, w = small.shape[:2]
            size = (max(32, -(-w // 32) * 32), max(32, -(-h // 32) * 32))
            self.text.setInputParams(1 / 255 / 0.225, size, (123.675, 116.28, 103.53))
            shapes, _ = self.text.detect(small)
            found += [np.asarray(shape, np.float32) / scale for shape in shapes]
        return found

    def read(self, image, shape):
        """The letters and digits in an outline, as well as the reader can."""
        # The detector starts at the lower left corner and goes round clockwise.
        lower_left, upper_left, upper_right, lower_right = shape
        if np.linalg.norm(upper_right - upper_left) < np.linalg.norm(lower_left - upper_left):
            return ""  # writing that stands upright
        square = np.float32([[0, 31], [0, 0], [99, 0], [99, 31]])
        flat = cv2.warpPerspective(image, cv2.getPerspectiveTransform(np.float32([lower_left, upper_left, upper_right, lower_right]), square), (100, 32))
        grey = cv2.cvtColor(flat, cv2.COLOR_BGR2GRAY)
        self.reader.setInput(cv2.dnn.blobFromImage(grey, 1 / 127.5, (100, 32), 127.5))
        out = self.reader.forward()
        best = out.reshape(out.shape[0], -1).argmax(axis=1)
        letters = "0123456789abcdefghijklmnopqrstuvwxyz"
        said, previous = [], 0
        for k in best:
            if k and k != previous:
                said.append(letters[k - 1] if k <= len(letters) else "")
            previous = k
        return "".join(said).upper()


# State, district, series, number. The reader mixes up letters and digits that
# look alike, so there is a strict form found anywhere and a loose one for the
# whole text.
_STATES = "AN|AP|AR|AS|BH|BR|CG|CH|DD|DL|DN|GA|GJ|HP|HR|JH|JK|KA|KL|LA|LD|MH|ML|MN|MP|MZ|NL|OD|OR|PB|PY|RJ|SK|TN|TR|TS|TG|UK|UP|WB"
_DIGIT, _BLURRED = "[0-9OQDILZSGBT]", "[0-9OQDILZSGBTAEUCJ]"
_STRICT = re.compile(rf"(?:{_STATES}){_DIGIT}{{1,2}}[A-Z0-9]{{0,3}}{_DIGIT}{{3,4}}")
_LOOSE_STATE = re.compile(rf"(?:{_STATES}){_BLURRED}{{2}}[A-Z0-9]{{1,3}}{_BLURRED}{{4}}")
_LOOSE = re.compile(rf"(?=.*[0-9])[A-Z0-9]{{2}}{_BLURRED}{{2}}[A-Z0-9]{{1,3}}{_BLURRED}{{4}}")


def looks_like_plate(words):
    text = re.sub(r"[^A-Z0-9]", "", words.upper())
    return bool(_STRICT.search(text) or _LOOSE_STATE.fullmatch(text) or _LOOSE.fullmatch(text))


# ---------------------------------------------------------------- hiding

def _cover(image, outline):
    """Nothing of what was there can be worked out again: six blurred cells remain."""
    h, w = image.shape[:2]
    x, y, bw, bh = cv2.boundingRect(outline.astype(np.int32))
    x0, y0, x1, y1 = max(0, x), max(0, y), min(w, x + bw), min(h, y + bh)
    if x1 - x0 < 2 or y1 - y0 < 2:
        return 0
    part = image[y0:y1, x0:x1]
    cells = cv2.resize(part, (3, 2), interpolation=cv2.INTER_AREA)
    flat = cv2.resize(cells, (x1 - x0, y1 - y0), interpolation=cv2.INTER_CUBIC)
    mask = np.zeros(part.shape[:2], np.uint8)
    cv2.fillPoly(mask, [(outline - (x0, y0)).astype(np.int32)], 255)
    part[mask > 0] = flat[mask > 0]
    return int((mask > 0).sum())


def _grow(outline, share):
    centre = outline.mean(axis=0)
    return centre + (outline - centre) * (1 + share)


def _ellipse(box, share):
    x0, y0, x1, y1 = box
    cx, cy, rx, ry = (x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2 * (1 + share), (y1 - y0) / 2 * (1 + share)
    angle = np.linspace(0, 2 * np.pi, 40, endpoint=False)
    return np.column_stack([cx + rx * np.cos(angle), cy + ry * np.sin(angle)])


def find_private(finder, image):
    """Outlines of faces and number plates."""
    with finder.lock:
        faces = finder.find_faces(image)
        vehicles = finder.find_vehicles(image)
        writing = finder.find_text(image)
        plates = []
        for shape in writing:
            x, y = shape.mean(axis=0)
            # A little beyond the vehicle: its outline is not exact.
            on_vehicle = any(a - 0.05 * (c - a) <= x <= c + 0.05 * (c - a) and b <= y <= d + 0.08 * (d - b) for a, b, c, d in vehicles)
            if on_vehicle or looks_like_plate(finder.read(image, shape)):
                plates.append(shape)
    return faces, plates


def hide(finder, data, quality=82):
    """Returns (JPEG, number of faces, number of plates). The JPEG is None when nothing was hidden."""
    image = decode(data)
    faces, plates = find_private(finder, image)
    if not faces and not plates:
        return None, 0, 0
    for box in faces:
        _cover(image, _ellipse(box, 0.25))
    for shape in plates:
        _cover(image, _grow(shape, 0.35))
    ok, out = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise NotAPhoto("The photo could not be written.")
    return out.tobytes(), _distinct([_box(_ellipse(b, 0)) for b in faces]), _distinct([_box(s) for s in plates])


def _box(outline):
    return (*outline.min(axis=0), *outline.max(axis=0))


def _distinct(boxes):
    """The same face is found at two sizes; count it once."""
    kept = []
    for a in boxes:
        middle = ((a[0] + a[2]) / 2, (a[1] + a[3]) / 2)
        if not any(b[0] <= middle[0] <= b[2] and b[1] <= middle[1] <= b[3] for b in kept):
            kept.append(a)
    return len(kept)


# ---------------------------------------------------------------- comparing

COMPARE_PX = 1000
MIN_MATCHES = 18  # points that agree on one movement of the camera
MIN_SHARED = 0.25  # of the new photo that the old one shows too
CHANGED = 0.45  # of _changes(); chosen on test photos, see docs
CALM = 1.5


def _points(grey):
    sift = cv2.SIFT_create(nfeatures=6000, contrastThreshold=0.01)
    keys, values = sift.detectAndCompute(cv2.createCLAHE(3.0, (8, 8)).apply(grey), None)
    if values is None or len(keys) < 8:
        return np.empty((0, 2), np.float32), None
    values = np.sqrt(values / (values.sum(axis=1, keepdims=True) + 1e-7))  # RootSIFT
    return np.float32([k.pt for k in keys]), values


def _good_movement(H, w, h):
    """A camera held by a person does not mirror, fold or shrink the road to a dot."""
    corners = cv2.perspectiveTransform(np.float32([[[0, 0], [w, 0], [w, h], [0, h]]]), H)[0]
    if not cv2.isContourConvex(corners.astype(np.float32)):
        return False
    area = cv2.contourArea(corners, oriented=True) / (w * h)
    return 0.1 < area < 10


def _bands(grey):
    """The pattern of the ground without the light that falls on it.

    A shadow multiplies the brightness, so in the logarithm it is only added and
    goes away with the slow changes. Its edge stays, as a thin line.
    """
    level = np.log(grey.astype(np.float32) + 12)
    return cv2.GaussianBlur(level, (0, 0), 2.0) - cv2.GaussianBlur(level, (0, 0), 9.0)


def _changes(old, new, shared):
    """0 where the pattern of the ground is the same, up to 1 where it is a different one."""
    a, b = _bands(old), _bands(new)
    mean = lambda x: cv2.GaussianBlur(x, (0, 0), 11.0)
    mean_a, mean_b = mean(a), mean(b)
    power_a, power_b = mean(a * a) - mean_a ** 2, mean(b * b) - mean_b ** 2
    both = mean(a * b) - mean_a * mean_b
    # Plain asphalt has little pattern of its own, only the noise of the camera.
    ground = float(np.median(np.maximum(power_a, power_b)[shared > 0])) if (shared > 0).any() else 0
    calm = 0.6 * ground + 2e-4
    score = 1 - np.clip((2 * both + calm) / (power_a + power_b + calm), 0, 1)
    score *= np.clip(np.maximum(power_a, power_b) / (CALM * ground + 4e-4), 0, 1)
    score[shared == 0] = 0
    return score


def _is_line(part):
    """The edge of a shadow, a cable or a kerb that moved a little: long and thin."""
    thick = 2 * float(cv2.distanceTransform(cv2.copyMakeBorder(part, 1, 1, 1, 1, cv2.BORDER_CONSTANT), cv2.DIST_L2, 3).max())
    return thick < 60 and float(part.sum()) > 2.6 * thick * thick


def compare(old_data, new_data):
    """Compares a photo of the place with a newer one.

    same_place: True, or None when it can't be said. Never False: two photos of
    one spot can have nothing in common, taken from two sides.
    changes: boxes in the new photo, as shares of its width and height.
    """
    # Both to one size, small photos too: everything below is measured in points of that size.
    old, new = (_scaled(decode(data), COMPARE_PX) for data in (old_data, new_data))
    old_grey, new_grey = (cv2.cvtColor(x, cv2.COLOR_BGR2GRAY) for x in (old, new))
    result = {"same_place": None, "matches": 0, "shared": 0.0, "changes": [], "changed_share": None}
    (points_a, values_a), (points_b, values_b) = _points(old_grey), _points(new_grey)
    if values_a is None or values_b is None:
        return result
    pairs = [p for p in cv2.BFMatcher(cv2.NORM_L2).knnMatch(values_a, values_b, k=2) if len(p) == 2]
    good = [m for m, n in pairs if m.distance < 0.78 * n.distance]
    if len(good) < 8:
        return result
    from_, to = points_a[[m.queryIdx for m in good]], points_b[[m.trainIdx for m in good]]
    cv2.setRNGSeed(7)  # the same two photos always give the same answer
    H, agree = cv2.findHomography(from_, to, cv2.USAC_MAGSAC, 4.0, maxIters=20000, confidence=0.9999)
    if H is None:
        return result
    agree = agree.ravel().astype(bool)
    # Many points on one spot, such as a sign, count once.
    cells = {(int(x) // 12, int(y) // 12) for x, y in to[agree]}
    result["matches"] = len(cells)
    h, w = new_grey.shape
    old_h, old_w = old_grey.shape
    if len(cells) < MIN_MATCHES or len(cells) < 0.12 * len({(int(x) // 12, int(y) // 12) for x, y in to}) or not _good_movement(H, old_w, old_h):
        return result
    shared = cv2.warpPerspective(np.full_like(old_grey, 255), H, (w, h), flags=cv2.INTER_NEAREST)
    result["shared"] = round(float((shared > 0).mean()), 3)
    if result["shared"] < MIN_SHARED:
        return result
    result["same_place"] = True

    warped = cv2.warpPerspective(old_grey, H, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    shared = cv2.erode(shared, np.ones((25, 25), np.uint8), borderValue=0)
    score = _changes(warped, new_grey, shared)
    mask = (score > CHANGED).astype(np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
    # Judged before neighbouring marks are joined, so that a hole next to a shadow stays.
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask)
    for k in range(1, count):
        x, y, bw, bh, _ = stats[k]
        part = (labels[y:y + bh, x:x + bw] == k).astype(np.uint8)
        if _is_line(part):
            mask[y:y + bh, x:x + bw][part > 0] = 0
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (41, 41)))
    count, _, stats, _ = cv2.connectedComponentsWithStats(mask)
    boxes = []
    for x, y, bw, bh, area in stats[1:count]:
        if area >= 0.004 * w * h:
            boxes.append((area, [round(x / w, 4), round(y / h, 4), round(bw / w, 4), round(bh / h, 4)]))
    boxes.sort(reverse=True)
    result["changes"] = [box for _, box in boxes[:6]]
    result["changed_share"] = round(sum(area for area, _ in boxes) / max(1, int((shared > 0).sum())), 4)
    return result
