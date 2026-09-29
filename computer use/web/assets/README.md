# Branding assets

`asu-wpcarey.png` — Arizona State University W. P. Carey School of Business
horizontal lockup, black. Extracted from the official print master
`ASU_CareyBusiness_3_Horiz_CMYK_Print_Black.eps` supplied by the user.

That file is a DOS EPS: a PostScript body with an embedded TIFF preview. The PNG
here is the TIFF preview (394 × 140, RGBA), which is the only raster the file
carries. It is sharp at the ~250 px display width used in the masthead, but it is
a preview, not the vector artwork.

**To replace it with the true vector**, convert the PostScript body on a machine
that has Ghostscript and drop the result in as `asu-wpcarey.svg`, then point the
`<img class="crest">` in `../index.html` at it:

```sh
gs -dNOPAUSE -dBATCH -sDEVICE=pdfwrite -sOutputFile=asu.pdf ASU_..._Black.eps
pdftocairo -svg asu.pdf asu-wpcarey.svg
```

The mark is an Arizona State University trademark; it is used here to identify
the sponsoring school on an internal research tool.
