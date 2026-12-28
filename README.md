# Tiiny PDF

Tiiny PDF extracts selectable text from a PDF, summarizes it with the Tiiny model gateway, and can read the summary aloud. You can also type or paste text to generate downloadable MP3 speech.

## Deploy on Tiiny Pocket

Submit the GitHub repository and the branch containing `Dockerfile` and `docker-compose.yml` to the Tiiny Agent Store. If you use a private repository, give the review platform read access. The Compose service declares `tiiny.web.port` as container TCP port `8080`. Tiiny Pocket assigns the host port.

The app reads `TIINY_BASE_URL` and `TIINY_API_KEY` from the server environment. The default URL is `http://host.docker.internal:8800/v1`. The device injects the API key at runtime. In the interface, select **Connect to Tiiny** to discover active models. Both text and speech can use the device default or a specific model.

PDF.js runs in the browser using assets from the container. The PDF file stays in the browser. Text and optional reference audio are sent through the app server to the configured Tiiny gateway. Scanned PDFs need OCR before they can be summarized.

## Run locally

Use Docker with Compose and a reachable Tiiny gateway. Set `TIINY_API_KEY` in your shell or an untracked `.env` file. Set `TIINY_BASE_URL` if your gateway uses a different OpenAI-compatible base URL.

```sh
docker compose build
docker compose run --rm -p 127.0.0.1:8080:8080 app
```

Open [Tiiny PDF](http://localhost:8080/). To build the image for Tiiny Pocket, run `docker buildx build --platform linux/arm64 .`.

## Source and license

Adapted from [codefitz/TiinyDev](https://github.com/codefitz/TiinyDev/blob/58b7300bd6fb9e49a450e62725017b24ab30f032/apps/tiiny_pdf.html). This version adds a container, bundled PDF.js assets, and a server-side Tiiny gateway connection. The Tiiny PDF source is distributed under the [Apache 2.0 license](LICENSE-APACHE). The repository also retains its original [MIT license](LICENSE).
