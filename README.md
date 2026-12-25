# Meme webcam

A web page that recognises 20 hand gestures and facial expressions with your webcam and covers your face with the matching meme. The video is processed in the browser and is never uploaded.

**Try it:** https://assilbelaiba.github.io/meme-webcam/

## How it works

webcam → MediaPipe finds points on the face, hands and body → `rules.js` compares distances between them → `app.js` shows the meme

| File | Job |
|---|---|
| `index.html`, `style.css` | the page and its look |
| `app.js` | webcam, MediaPipe, drawing, sound |
| `rules.js` | the gesture rules |
| `lib/`, `models/` | MediaPipe and its tracking models |

## Run it on your computer

Browsers block modules opened as plain files, so start a small server in this folder:

```
npx serve
```

## Credits

- Based on [itsgiving](https://github.com/gazijarin/itsgiving) by gazijarin (MIT, see `LICENSE.txt`), rewritten in JavaScript.
- Tracking by [MediaPipe](https://ai.google.dev/edge/mediapipe) (Apache 2.0, see `lib/LICENSE.txt`).
- The meme images belong to their owners.
