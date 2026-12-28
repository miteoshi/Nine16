# Nine16

Records your screen, or turns a track into a visual that follows the sound, at Instagram Reel size (1080 x 1920). Works on Windows and Mac.

## Install

**Windows:** run `Nine16-Setup.exe`. Windows may show "Windows protected your PC" because the app isn't signed with a paid certificate. Choose **More info**, then **Run anyway**.

**Mac:** open the DMG for your Mac (`arm64` for M-series, `x64` for Intel) and drag Nine16 onto Applications. The first time you open it, macOS blocks it because the app isn't signed with a paid certificate. Go to **System Settings > Privacy & Security** and choose **Open Anyway**. Then allow Nine16 under **Screen & System Audio Recording** and reopen it. Needs macOS 13 or later, and 14.2 or later to record computer sound.

## Connect Instagram (once)

1. Switch your Instagram account to Creator or Business, and link it to a Facebook Page you manage.
2. At https://developers.facebook.com/apps/ create an app and add the use case for managing Instagram content, using the setup **with Facebook login**. It needs these permissions: `instagram_basic`, `instagram_content_publish`, `pages_show_list`, `pages_read_engagement`.
3. Leave the app in Development mode. Your own account can post without Meta's app review, and Meta allows the `http://localhost` login address in this mode.
4. In Nine16, choose **Connect Instagram** and paste the App ID and App secret from **App settings > Basic**. Your browser opens to log in.

Both values and the login are stored encrypted on your computer and are only sent to Meta.

## GIFs

Google closed the Tenor API on 30 June 2026, so search uses GIPHY. Get a free key at https://developers.giphy.com/dashboard/ and paste it in once. **Choose a GIF file** needs no key, and works with GIFs saved from tenor.com.

## Export settings

| | Save to Downloads | Post to Instagram |
|---|---|---|
| Video | H.264, 1080 x 1920, 30 fps | the same |
| Audio | AAC 320 kbps, 48 kHz stereo | AAC 128 kbps, the limit in Meta's upload specification |

Recordings capture lossless audio and are brought to about -14 LUFS. Your own tracks keep their level, and are only turned down if their peaks would clip.

## Run from source

```
npm install
npm start
npm run dist:win     # on Windows
npm run dist:mac     # on a Mac
```

The app includes FFmpeg (GPL), and the DM Mono and Instrument Sans fonts (OFL).
