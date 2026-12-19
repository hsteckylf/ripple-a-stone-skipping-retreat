# Recorded audio (optional)

By default all music, ambience and splash sounds are generated in code. To use
real recordings instead:

1. Put the files in this folder. Use `.mp3` or `.m4a` so they play everywhere, including iOS Safari.
2. List them in `manifest.json`:

```json
{
  "beach":      { "music": "audio/beach-music.mp3", "ambience": "audio/beach-waves.mp3" },
  "pond":       { "music": null, "ambience": "audio/pond-wind.mp3" },
  "rainforest": { "music": null, "ambience": "audio/rainforest.mp3" },
  "sfx": {
    "skip":  ["audio/skip-1.mp3", "audio/skip-2.mp3"],
    "plop":  ["audio/plop-1.mp3"],
    "slide": []
  }
}
```

- `music` and `ambience` files loop, so use seamless loops of 1 to 3 minutes.
- `sfx` entries are lists: one is picked at random each time, with a small pitch variation. Keep them short (under 1 s) and dry, without reverb.
- Any slot left `null` or `[]` keeps the generated sound.
- After adding files, bump `VERSION` in `sw.js` so installed copies download them.

Only use audio you have the rights to. CC0 sources such as Freesound (filter by CC0) or Pixabay audio are a good start. Keep credits here if the license asks for them.
