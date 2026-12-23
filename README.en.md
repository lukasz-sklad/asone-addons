# AsOne – browser and Thunderbird add-ons

[Polski](README.md) · **English**

Send photos straight to [AsOne](https://github.com/LucasTerg/AsOne), a free and open-source photo editor:

- **Browser add-on** (Chrome, Brave, Firefox 140+) – finds the product photos and the product name on a page.
- **Thunderbird add-on** (Thunderbird 140+) – takes the photos attached to a message.

The photos go only to AsOne on your own computer. You need AsOne 0.1.38 or newer on Windows, macOS or Linux.
The add-ons are in Polish only for now, so the button names below come with a translation.

## Install

1. Install the add-on:
   - **Chrome, Brave:** download this repository, open `chrome://extensions`, turn on **Developer mode**,
     click **Load unpacked** and choose the `chrome-asone/` folder.
   - **Firefox:** install it from [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/asone/).
     To try the version from this repository, open `about:debugging#/runtime/this-firefox`, click
     **Load Temporary Add-on…** and choose `chrome-asone/manifest.json` (Firefox removes it when you close
     the browser).
   - **Thunderbird:** in AsOne 0.1.39 or newer open **Preferences › Browser add-ons** and click **Download** next
     to Thunderbird, or get the `.xpi` file from the
     [latest release](https://github.com/lukasz-sklad/asone-addons/releases/latest), or build it yourself with
     `tools/thunderbird/spakuj.sh` (needs Bash and Python 3). Then open **Add-ons and Themes**,
     click ⚙ › **Install Add-on From File…** and choose that file.
2. In AsOne turn on **Preferences › Browser add-ons › Receive photos from the browser**.
3. In the add-on options click **Połącz z AsOne** (*Connect to AsOne*), then **Allow** in the AsOne window.

On Linux and FreeBSD, AsOne 0.1.39 or newer can receive photos even while it is closed: click
**Preferences › Browser add-ons › Advanced › Install the permanent bridge** and turn on
**Preferences › Interface › Single program window**. The Flatpak version of AsOne gets it in the next release
(after 0.1.39); the system may then ask you to allow it to run in the background. Windows and macOS do not have it yet.

## Use

- **Product photos:** click the add-on icon on a product page, adjust the selection and click
  **Otwórz zaznaczone w AsOne** (*Open selected in AsOne*).
- **One photo:** right-click it and choose **Otwórz obraz w AsOne** (*Open image in AsOne*).
- **Photos from a message:** open the message, click **Otwórz w AsOne** (*Open in AsOne*), then
  **Wyślij do AsOne** (*Send to AsOne*).

Photos you have already sent are marked with ✓.

More details, in Polish: [README](README.md), [privacy policy](PRIVACY.md), [technical docs](docs/README.md).

## License

MIT OR Apache-2.0 – see [LICENSE-MIT](LICENSE-MIT) and [LICENSE-APACHE](LICENSE-APACHE).
