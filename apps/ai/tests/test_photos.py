"""Needs the models: python get_models.py"""

from pathlib import Path

import cv2
import numpy as np
import pytest

from civicfix_ai import photos

HERE = Path(__file__).parent


@pytest.fixture(scope="session")
def finder():
    return photos.Finder()


def jpeg(image, quality=88):
    return cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, quality])[1].tobytes()


def road(width=1200):
    image = cv2.imread(str(HERE / "road.jpg"))
    return cv2.resize(image, (width, round(image.shape[0] * width / image.shape[1])))


def ground(seed, size=(700, 1000)):
    """Made-up asphalt: speckles of several sizes and a few cracks."""
    rng = np.random.default_rng(seed)
    image = np.full(size, 118.0)
    for scale, strength in ((1, 14), (3, 16), (9, 18), (40, 14)):
        grain = rng.normal(0, 1, (size[0] // scale + 2, size[1] // scale + 2)).astype(np.float32)
        image += strength * cv2.resize(grain, (size[1], size[0]), interpolation=cv2.INTER_CUBIC)
    image = np.clip(image, 0, 255).astype(np.uint8)
    for _ in range(12):
        path = np.cumsum(rng.integers(-28, 29, (30, 2)), axis=0) + rng.integers(100, 700, 2)
        cv2.polylines(image, [path.astype(np.int32)], False, int(rng.integers(30, 80)), 2, cv2.LINE_AA)
    return cv2.cvtColor(image, cv2.COLOR_GRAY2BGR)


def with_hole(image, centre=(620, 400), size=(110, 70)):
    out = image.copy()
    rng = np.random.default_rng(5)
    mask = np.zeros(image.shape[:2], np.uint8)
    cv2.ellipse(mask, centre, size, 10, 0, 360, 255, -1)
    stones = cv2.resize(rng.normal(60, 30, (120, 170)).astype(np.float32), (image.shape[1], image.shape[0]))
    out[mask > 0] = np.clip(stones, 0, 255).astype(np.uint8)[mask > 0][:, None]
    return out


def seen_again(image, light=1.0):
    """From half a step to the side, in other light."""
    h, w = image.shape[:2]
    H = cv2.getPerspectiveTransform(np.float32([[0, 0], [w, 0], [w, h], [0, h]]),
                                    np.float32([[40, 25], [w - 10, -20], [w + 30, h - 15], [-25, h + 30]]))
    return np.clip(cv2.warpPerspective(image, H, (w, h), borderMode=cv2.BORDER_REFLECT) * light, 0, 255).astype(np.uint8)


# ---------------------------------------------------------------- hiding

def plate(text="KA 05 MN 4821"):
    image = np.full((90, 420, 3), 245, np.uint8)
    cv2.putText(image, text, (14, 62), cv2.FONT_HERSHEY_DUPLEX, 1.5, (20, 20, 20), 4, cv2.LINE_AA)
    return image


def test_a_face_is_hidden_and_can_not_be_found_again(finder):
    image, face = road(), cv2.imread(str(HERE / "face.jpg"))
    image[40:40 + face.shape[0], 60:60 + face.shape[1]] = face
    out, faces, _ = photos.hide(finder, jpeg(image))
    assert faces == 1
    hidden = photos.decode(out)
    assert not finder.find_faces(hidden)
    # The rest of the photo is as it was.
    assert np.abs(hidden[400:].astype(int) - image[400:]).mean() < 6


def test_small_faces_are_found_too(finder):
    image, face = road(1600), cv2.imread(str(HERE / "face.jpg"))
    small = cv2.resize(face, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA)
    image[60:60 + small.shape[0], 900:900 + small.shape[1]] = small
    assert photos.hide(finder, jpeg(image))[1] == 1


def test_a_number_plate_is_hidden_even_without_a_car(finder):
    image = road()
    image[100:190, 300:720] = plate()
    out, _, plates = photos.hide(finder, jpeg(image))
    assert plates == 1
    hidden = photos.decode(out)
    assert not any(photos.looks_like_plate(finder.read(hidden, s)) for s in finder.find_text(hidden))


def test_a_street_sign_stays(finder):
    image = road()
    image[100:190, 300:720] = plate("GANDHI ROAD")
    out, faces, plates = photos.hide(finder, jpeg(image))
    assert (faces, plates) == (0, 0) and out is None


@pytest.mark.parametrize("text", ["KA05MN4821", "KA 5 A 1234", "MH12DE1433", "KAOSNB1786", "22BH1234AA KA01AB1234", "DL8CAF5030"])
def test_reads_like_a_plate(text):
    assert photos.looks_like_plate(text)


@pytest.mark.parametrize("text", ["GANDHI ROAD", "STOP", "NO PARKING", "BANGALORE", "KARNATAKA BANK", "1234", "", "MEDICALS", "HOSPITAL ROAD"])
def test_does_not_read_like_a_plate(text):
    assert not photos.looks_like_plate(text)


def test_something_else_than_a_photo_is_refused(finder):
    for data in (b"", b"not a photo", jpeg(np.zeros((4, 4, 3), np.uint8))):
        with pytest.raises(photos.NotAPhoto):
            photos.hide(finder, data)


# ---------------------------------------------------------------- comparing

def test_new_damage_is_marked_where_it_is():
    before, after = ground(1), seen_again(with_hole(ground(1)), 0.85)
    result = photos.compare(jpeg(before), jpeg(after))
    assert result["same_place"] is True
    assert result["changes"], "nothing marked"
    x, y, w, h = result["changes"][0]
    assert x < 0.62 < x + w and y < 0.57 < y + h
    assert w * h < 0.2


def test_small_photos_work_as_well():
    small = lambda image: cv2.resize(image, None, fx=0.35, fy=0.35, interpolation=cv2.INTER_AREA)
    result = photos.compare(jpeg(small(ground(1))), jpeg(small(seen_again(with_hole(ground(1))))))
    assert result["same_place"] is True
    x, y, w, h = result["changes"][0]
    assert x < 0.62 < x + w and y < 0.57 < y + h


def test_the_same_road_in_other_light_has_no_marks():
    result = photos.compare(jpeg(ground(1)), jpeg(seen_again(ground(1), 1.2)))
    assert result["same_place"] is True and result["changes"] == []


def test_a_shadow_is_not_damage():
    after = seen_again(ground(1))
    after[:, 420:640] = (after[:, 420:640] * 0.5).astype(np.uint8)
    result = photos.compare(jpeg(ground(1)), jpeg(after))
    assert result["same_place"] is True and result["changes"] == []


def test_two_places_are_never_called_the_same():
    result = photos.compare(jpeg(ground(1)), jpeg(ground(2)))
    assert result["same_place"] is None and result["changes"] == [] and result["changed_share"] is None


def test_a_plain_photo_gives_no_answer_instead_of_an_error():
    result = photos.compare(jpeg(np.full((400, 600, 3), 128, np.uint8)), jpeg(ground(1)))
    assert result["same_place"] is None


def test_the_answer_is_always_the_same():
    first = photos.compare(jpeg(ground(1)), jpeg(seen_again(with_hole(ground(1)))))
    assert first == photos.compare(jpeg(ground(1)), jpeg(seen_again(with_hole(ground(1)))))
