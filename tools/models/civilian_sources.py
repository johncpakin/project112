"""Cache only the MakeHuman inputs needed for civilian.py. Run from the project root."""

import hashlib
import shutil
import sys
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile

root = Path(__file__).resolve().parents[2] / "assets/raw/civilians"
root.mkdir(parents=True, exist_ok=True)
repo = "https://raw.githubusercontent.com/makehumancommunity/makehuman/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data/"
pack = (
    "https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip"
)


def cache(url, filename, digest):
    path = root / filename
    if not path.exists():
        with urlopen(url, timeout=120) as response, path.with_suffix(".partial").open("wb") as target:
            shutil.copyfileobj(response, target)
        path.with_suffix(".partial").replace(path)
    with path.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != digest:
            raise ValueError(f"Unexpected source checksum for {path}. Inspect it before rebuilding.")
    return path


for src, digest in {
    "3dobjs/base.obj": "8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c",
    "rigs/default.mhskel": "99f179bce0aa850b45d4191a1d0d234c5851f881c057439470ded3bddf729a24",
    "rigs/default_weights.mhw": "0f3641d651ae3d00ad6b4ccee43142edb109d3bd909d27d9e4139ef1beed8625",
    "targets/macrodetails/caucasian-male-young.target": "70e228ba7164737dae664454394536fc5935fa48d333c1a97d77e2dc6eacc5f5",
}.items():
    cache(repo + src, Path(src).name, digest)

folders = (
    "clothes/male_casualsuit03/",
    "clothes/male_elegantsuit01/",
    "clothes/shoes03/",
    "clothes/shoes04/",
    "clothes/male_casualsuit05/",
    "clothes/male_casualsuit06/",
    "clothes/male_worksuit01/",
    "clothes/shoes02/",
    "eyes/low-poly/",
    "eyes/materials/grey_eye.png",
    "teeth/teeth_base/",
    "skins/middleage_caucasian_male/",
    "hair/short02/",
)
with ZipFile(
    cache(pack, "assets.zip", "b542127a8e25547c7c29c19f2d1d2adb9a664c80396ecd694095dbc8028a0107")
) as assets:
    for name in assets.namelist():
        if name.startswith(folders) and not (root / name).exists():
            assets.extract(name, root)


if "--infected" in sys.argv:
    for name, digest in {
        "macrodetails/caucasian-male-old": "b0d2b1d58cba0358af59833740e70229265f7da1c20a11240f4123b7192cfd6d",
        "macrodetails/universal-male-old-averagemuscle-minweight": "dd7cae80610fc806b424f0b26d43994060053c9dd15f141001ca4e60479ddd5e",
        "macrodetails/universal-male-young-maxmuscle-minweight": "5873f11edc96fde72a79ec35fa1d292a6a1a594b5eadfd82d59faf48834561de",
        "forehead/forehead-temple-decr": "87e64d4445da6c36d19eb1543be6c1047184d2a830314e48d522a1789b921612",
        "stomach/stomach-tone-incr": "0fc4629f4f38b7c83dadc3a1a650f0db6e8c50f974ff57eb920d4881cadcf0d9",
        "cheek/l-cheek-bones-incr": "244ffa39d2d2db94ff15130719346b4cae2236bf2a309c5682eac352da06be50",
        "cheek/l-cheek-volume-decr": "527d19395f33c02caf3b32254e78702156cdf63c17e4c0e3dd79cca004fa27be",
        "cheek/r-cheek-bones-incr": "a393f67acce21568ab832091daadab267685d464492647cb0c4e8cb5af58c4c9",
        "cheek/r-cheek-volume-decr": "3a356f2f6434ccefa633981dff1b7866ce1feb8427918f35f81b6adffa4599b5",
        "expression/units/caucasian/mouth-open": "07377ba3a3eb1b92b00029908f896ea1f8cc50356789f54268d897f2e89c2843",
        "expression/units/caucasian/mouth-upward-retraction": "aaaed4ee0c13401352b4b6dc8d0bccb61bfda0996ed2718a456a0c32e5f32d0a",
        "expression/units/caucasian/mouth-depression-retraction": "0ebefb40c4374e628c9595a74f5222bff6323474c87d2d93d1249593806bdc23",
        "expression/units/caucasian/eyebrows-left-down": "89999e77f486dda420fde6d67ca7e32e885d80e816111e776ff292efe41b209d",
        "expression/units/caucasian/eyebrows-right-down": "86f0d1440944fa4754d24c128f7d105f6a93dbd6ce9204be972bcb2ad5be4cec",
        "expression/units/caucasian/eye-left-opened-up": "c379cbc9106315180fc5646ff8fd063268f47d2f564598606559d82a589c1310",
        "expression/units/caucasian/nose-right-elevation": "4ebad1433573bc5b9577dc5808537752e93c68e59f4422472b2e753b53a260f0",
        "expression/units/caucasian/neck-platysma": "3f0fba349a5724eef7a9c9473acdbb43a9e8e77b4864e69d743f0b3676e44769",
    }.items():
        cache(repo + "targets/" + name + ".target", Path(name).name + ".target", digest)
