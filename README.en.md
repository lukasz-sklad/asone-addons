# AsOne – browser and Thunderbird add-ons

[Polski](README.md) · **English**

Send photos straight to [AsOne](https://github.com/LucasTerg/AsOne), a free and open-source photo editor:

- **Browser add-on** (Chrome, Brave, Firefox 140+) – finds the product photos and the product name on a page.
- **Thunderbird add-on** (Thunderbird 140+) – takes the photos attached to a message.

The photos go only to AsOne on your own computer. You need AsOne 0.1.38 or newer on Windows, macOS or Linux.
The add-ons are in Polish only for now, so the button names below come with a translation.

## Install

1. Download this repository and load the add-on:
   - **Chrome, Brave:** open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose
     the `chrome-asone/` folder.
   - **Firefox:** open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and choose
     `chrome-asone/manifest.json`. Firefox removes it when you close the browser.
   - **Thunderbird:** run `tools/thunderbird/spakuj.sh` (needs Bash and Python 3), then open **Add-ons and Themes**,
     click ⚙ › **Install Add-on From File…** and choose the `.xpi` file.
2. In AsOne turn on **Preferences › Browser add-ons › Receive photos from the browser**.
3. In the add-on options click **Połącz z AsOne** (*Connect to AsOne*), then **Allow** in the AsOne window.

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
