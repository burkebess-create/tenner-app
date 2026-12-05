import sys, zipfile
src, dex, out = sys.argv[1:4]
zin = zipfile.ZipFile(src)
with zipfile.ZipFile(out, "w") as zout:
    def add(info, data):
        if info.compress_type == zipfile.ZIP_STORED:
            # pad the local header's extra field so file data starts on a 4-byte boundary
            hdr = 30 + len(info.filename.encode())
            off = zout.fp.tell() + hdr
            info.extra = b"\0" * ((4 - off % 4) % 4)
        zout.writestr(info, data)
    for info in zin.infolist():
        ni = zipfile.ZipInfo(info.filename, date_time=(2020,1,1,0,0,0))
        ni.compress_type = zipfile.ZIP_STORED if info.filename == "resources.arsc" or info.filename.endswith(".png") else zipfile.ZIP_DEFLATED
        add(ni, zin.read(info.filename))
    ni = zipfile.ZipInfo("classes.dex", date_time=(2020,1,1,0,0,0)); ni.compress_type = zipfile.ZIP_DEFLATED
    add(ni, open(dex, "rb").read())
