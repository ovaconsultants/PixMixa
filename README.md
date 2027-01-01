# PixMixa

A local React and FastAPI studio for photo editing, AI-assisted retouching and FFmpeg video editing.

## Accounts and deployment

With no Supabase settings, PixMixa runs in guest mode. The editors use the original browser-local project library. Accounts, admin tools and database telemetry are disabled. Guest editing APIs are public, including AI processing. Apply hosting rate limits before connecting paid inference.

Follow [Supabase setup and verification](supabase/README.md) to enable accounts. Set VITE_PIX_GUEST_MODE=false on the frontend and PIX_GUEST_MODE=false on the API to require sign-in even if credentials are missing. Rebuild and redeploy both projects. Set both flags to true to keep guest mode during partial setup.

## Passport Photo Maker

Open **Passport Photo Maker** at `/passport-photo-maker`. The tool uses the browser's image decoder, including HEIC where available. Automatic checks run locally. Only choosing **Remove Glasses with AI** sends a face crop and mask to the configured PixMixa FastAPI server. The crop and print layouts are independent of the project library. The client uses [MediaPipe Face Detector](https://ai.google.dev/edge/mediapipe/solutions/vision/face_detector) with the bundled [BlazeFace short-range model](https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite). Review the MediaPipe Tasks NOTICE in the frontend dependency for its metrics disclosure.

Automatic framing uses a local [MediaPipe Face Landmarker](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task) and person segmentation to estimate the visible head boundary. The [US composition template](https://travel.state.gov/content/travel/en/us-visas/visa-information-resources/photos/photo-composition-template.html) supplies the paper eye line. The Helsinki print preset uses a framing estimate where the mission gives no head range. Reset returns to the centered full-size crop. Auto Adjust Photo recomputes from the source. Always check shoulders and hair and use an appropriate original.

Eyewear detection runs in an ONNX Runtime Web worker. The bundled [Glasses Detector v1.0.0](https://github.com/mantasu/glasses-detector/releases/tag/v1.0.0) models use the tiny anyglasses and sunglasses classifiers and frames and full segmentation weights exported to ONNX opset 17 with a 256 px square RGB input. See `frontend/public/eyewear/LICENSE.txt`. Detection cannot determine a prescription or reliably distinguish every tint. The optional removal action requires the existing FastAPI photo dependencies and LaMa model at `/api/photo/remove`. The service only processes the requested region. AI results can change identity and are for reference only. Do not submit them. Changing the crop or preset clears the edit.

Background checks run on the cropped original using the bundled [MediaPipe Selfie Segmenter v1](https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite). No additional server configuration is required. Country defaults in `frontend/passportBackground.mjs` can be overridden with a document's `backgroundRule`. RGB and texture thresholds are estimates. A detected mismatch offers an optional AI reference copy. Do not submit digitally replaced backgrounds. Crop and document changes restore the original. Set `TEST_BACKGROUND=1` for the additional browser tests with the square scikit-image astronaut fixture.

Each entry in `frontend/passportSpec.mjs` records a specific document format and its official source. Review the linked rules for your application location. Head sizes and lighting checks are estimates. The US 4 × 6 layout uses a shared center cut. The calibration line should measure 25.4 mm. Check the printed width and height before submission.

Run `node --test frontend/passportSpec.test.mjs` to check pagination and layout. With the frontend running, `node passport.test.cjs path/to/test-portrait.jpg` exercises upload, preview, print and downloads in Edge. This test saves sample exports and screenshots in a temporary directory. Use a non-sensitive fixture.

## Start on Windows (PowerShell)

Install Python 3.12, Node.js 22.12+ with npm, and FFmpeg with ffprobe, AAC and libx264. For example, on a fresh machine with Windows Package Manager run:

```powershell
winget install -e --id Python.Python.3.12
winget install -e --id OpenJS.NodeJS.LTS
winget install -e --id Gyan.FFmpeg
```

Reopen PowerShell and run the one-time setup from the project root.

```powershell
npm ci
npm --prefix frontend ci
python -m venv backend\.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend\full-requirements.txt
.\backend\.venv\Scripts\python.exe backend\setup_models.py
.\backend\.venv\Scripts\python.exe backend\dependencies.py
```

To start both servers, run this command from the project root.

```powershell
npm start
```

Open http://localhost:5173 or the URL printed by Vite. Vite forwards /api to http://127.0.0.1:8000. Interactive API docs are at http://127.0.0.1:8000/docs. Press Ctrl+C to stop both servers.

## Photo editor

Open **Photo** to crop, adjust colors, paint, add layers, compare with the original and export PNG, JPEG or WebP. Projects autosave to IndexedDB in the current browser profile. Reset restores the original file. Keep a copy of your original and export finished work before clearing site data.

### Optional local photo inference

With the Python 3.12 environment above, run these commands once from the repository root.

```powershell
.\backend\.venv\Scripts\python.exe -m pip install -r backend\photo-requirements.txt
.\backend\.venv\Scripts\python.exe backend\download_models.py
```

The downloader checks SHA-256 hashes and stores the weights under backend/models. It needs internet access during setup. Restart FastAPI after installing dependencies. Models load on first use. Check the upstream weight licenses before redistribution or commercial deployment. Model sources are listed in backend/download_models.py.

- **AI tools** sends a preview to the configured FastAPI server. Tap each person or object to add to the selection. SlimSAM uses a whole-object candidate for Person and a confidence-ranked mask for Object. Check the purple overlay. Refine with Magic eraser or Subtract. Use Select → Refine in AI tools for a freehand or rectangular mask.
- **Remove** and **Move** send the full rendered PNG and mask for LaMa inpainting. The model works on a 512 × 512 context crop. The server blends the repair back at the requested output dimensions. Shadows and fine edges can need another pass. Move adds the subject as a layer. Copy keeps a transparent cutout in editor memory across Open photo actions. Paste as layer and adjust position, size, rotation and opacity in Layers.
- **Background** uses U²-Net for automatic foreground extraction and SegFormer for sky masks. For sky brightness, choose Edit sky and leave Original selected. For replacement, choose Image, Solid or Gradient. Set crop and rotation before making a mask. Stored masks follow the output frame. Layers render above the background.
- **Adjust** offers browser-based Auto-enhance and server-assisted AI enhance. The latter uses U²-Net to apply separate detail and tone adjustments to foreground and background. FSRCNN handles tiled 2× upscaling for inputs up to 8 megapixels and 6000 px per side. The general output limit is 32 megapixels and 12000 px per side.
- **Retouch selection** applies adjustable browser filters to the selected region. Brush over eyes or teeth first. Healing uses OpenCV on the server. Removal, healing, moving, retouching, AI enhancement and upscaling merge visible edits into a new raster. Undo restores the prior layer stack during the session.
- The browser handles standard editing, person isolation with MediaPipe, project storage and exports. No paid API is used. The local server processes one photo request at a time and caches the last SlimSAM embedding in memory. Cancel aborts the request. Native image codecs and individual upscale tiles may finish before the server becomes available again.

### AI Background Studio

Open Photo → Background → Change Background. Upload a JPG, JPEG, PNG or WebP, or choose a local gallery scene. The initial replacement sends the cropped source at up to 2048 pixels on the long side to FastAPI. The server refines the U²-Net mask against image edges. The replacement file stays in the browser. Change backgrounds again with Replace Background to reuse the mask. Gallery sources and the Unsplash license link are in frontend/public/backdrops/credits.txt.

Use Choose subjects → Start over to tap specific people or objects. Use Restore and Erase to paint corrections. Purple shows what will stay. Done returns to the composite. Auto detect starts a new mask. Set the photo crop and rotation first, since corrections are anchored to the frame.

Adjust Background crops and fits the backdrop proportionally. At 100% zoom or higher, rotation and panning enlarge the backdrop as needed to cover the frame. Lower zoom levels can expose transparent margins. Adjust Subject transforms the cutout independently. Blend edges and light offers feathering, optional brightness and temperature matching based on the masked image colors, and a soft shadow below the subject bounds. Shadow position is estimated. Use PNG for transparency.

### PixMixa AI Assistant

After upload or a committed edit, the browser measures visible pixels for brightness, contrast, color, edge detail and framing. Even with chat closed it sends a PNG preview (long edge up to 540 pixels) to the configured PixMixa server at `/api/ai/analyze` after a short pause. Local DETR and SegFormer models estimate objects and sky coverage. Suggestions are based on those estimates and measured pixels. A busy or unavailable vision service leaves pixel analysis available. The language planner receives text and edit context. No additional external API is required.

Browse the suggestion cards or choose **Improve My Photo** for a reversible set of tonal and detail adjustments. Subject-specific changes such as a white backdrop or sky color have separate previews. Ask for a professional look, then choose a finish. Try saying "Just a little" in a brightness preview, followed by "Yes, and improve contrast too." This commits brightness and previews contrast separately. Use the scan icon to revisit analysis or the trash icon to clear chat.


Open a photo and click the floating **Assistant** bubble in the lower right. Minimize it with the close icon or Escape. Choose **Add text** to preview a caption, adjust font, size and color, tap the photo to position it, and apply it as an editable layer. Use the photo inference setup above, including a fresh run of download_models.py on existing installations. The two additional files are DETR ResNet-50 panoptic for named objects and PP-OCRv4 for text detection. No account or cloud API is required.

- Try ?Make his hair a little longer? for a subtle extension of visible hair. If prompted, tap the hair near the crown. The editor uses the MediaPipe hair segmenter and stretches existing hair texture at the edges. Review the outline before applying. It cannot invent hair on a bald scalp or generate a different hairstyle. Existing installs need the updated photo requirements and another run of download_models.py.
- Choose **Select to remove** to mark an object directly. Tap to detect its outline or drag a tight rectangle. Add multiple areas, check the purple overlay, then choose **Preview removal**. Apply the preview or discard it. Cancel clears the temporary marks.
- Try “Remove the person on the right and change the background to a garden” or “Crop to 4:5, increase brightness by 15 and add text "Sunday" at the top.” Compare before, then Apply changes or Discard. Apply records the entire request as one undo step. Raster operations such as removal, enhancement and cropping merge existing layers. Undo restores them during the session.
- For “remove everyone except me”, tap the person to keep. When several objects match, choose a position or tap one. For precise work, brush a region with AI tools and ask to remove the selection. “Remove text” targets all detected writing. Check for missed text or unwanted changes before applying.
- Use the paperclip to attach a JPG, PNG or WebP up to 50 MB and 32 MP. Try “Use the uploaded image as my background”, “Replace the sky with my attached photo” or “Add the attached object”. Added objects come from an attachment. The assistant can extract the foreground and add it as a layer.
#### Local instruction model and dictation

Install the planner and speech dependencies in the backend environment. The Windows CPU wheel targets Python 3.12 x64. Other platforms need a compatible llama-cpp-python build.

~~~powershell
.\backend\.venv\Scripts\python.exe -m pip install -r backend\voice-requirements.txt -r backend\assistant-requirements.txt
.\backend\.venv\Scripts\python.exe backend\download_assistant.py
.\backend\.venv\Scripts\python.exe backend\download_voice.py
~~~

Restart the backend after installation. The default planner uses Qwen2.5-1.5B-Instruct Q4_K_M through llama.cpp on CPU. This small quantized model fits a laptop but can misunderstand instructions. Check the preview before applying. Startup loads the weights and embedded tokenizer once per process. The first request also processes the tool definitions.

| Backend variable | Default and meaning |
| --- | --- |
| LLM_PROVIDER | local, or openai-compatible for an existing server such as Ollama or vLLM |
| LLM_MODEL | qwen.gguf under backend/models for local ChatML models, or qwen2.5:1.5b for HTTP |
| LLM_ENDPOINT | http://127.0.0.1:11434/v1/chat/completions for HTTP |
| LLM_TIMEOUT | 75 seconds |
| LLM_MAX_TOKENS | 200 output tokens, capped at 512 |
| LLM_GPU_LAYERS | -1 for all layers on an offload-capable build, 0 for CPU |
| LLM_API_KEY | Optional server-side bearer token for HTTP |

Set these in the server process environment. A remote provider receives the instruction, recent messages and editing metadata. The planner receives no image pixels or audio. The server validates up to eight tools before the browser runs them. Detection and inpainting send image data to PixMixa. Project history stores up to 60 messages. Attachments remain available during the session until removed or replaced.

Dictation is hidden by default. Set VITE_ASSISTANT_DICTATION=true in the frontend build environment and restart Vite to enable it for voice testing. Use the microphone inside the draft over HTTPS or localhost in a browser with MediaRecorder and Web Audio. Choose a language and tap the microphone. Tap the square to stop, or wait ten seconds after speaking. Recording also stops at 59 seconds. Cancel discards the recording. Stop submits the clip to the PixMixa server for local Whisper transcription. Review the appended text and click Send to run the instruction. Install the dependencies in backend/voice-requirements.txt for PyAV container decoding.

From backend run .venv\Scripts\python.exe -m unittest test_planner test_voice. For the browser check run node voice.test.cjs brighter.wav silence.wav using a short recording of “Make this picture brighter” with at least twelve seconds of trailing silence and a separate silent WAV file.


#### Inference and deployment checks

The default [Qwen2.5-1.5B-Instruct GGUF](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) uses the Apache 2.0 license. The download script checks the SHA-256 of the 1.12 GB Q4_K_M file. Keep the weights in backend/models on persistent disk. Include the upstream license and notices if redistributing weights.

From the repository root, verify the Python service independently and then start PixMixa.

~~~powershell
.\backend\.venv\Scripts\python.exe backend\llm_service.py "Get rid of the person on the left."
npm.cmd start
~~~

In another terminal, check the server and send an instruction.

~~~powershell
Invoke-RestMethod http://127.0.0.1:8000/api/ai/health
Invoke-RestMethod http://127.0.0.1:8000/api/ai/interpret -Method Post -ContentType application/json -Body '{"prompt":"Remove the person on the left."}'
~~~

- GET /api/ai/health reports local load status, model name, device and busy state. A missing local model returns 503. For an HTTP provider the status is remote-unverified until you check inference separately.
- POST /api/ai/interpret and POST /api/assistant/plan share a validated planner. The Python function is async. Await generate_response(prompt, conversation_history) for raw generated JSON, passing a list of up to six turns with boolean user and string text fields. Use the API for validated operations. Input is limited to 600 characters and the local context window is 4096 tokens including the response.
- POST /api/photo/{action} supplies masks and processed image data to the existing browser renderer. The editor keeps the original image, selections, last operations and recent turns with its undoable state. A plan alone does not commit an edit. Review the canvas and apply or discard the preview.
- From backend run .venv\Scripts\python.exe -m unittest test_planner for real local inference and schema checks. Run the browser checks below separately to avoid competing for CPU. The model is shared within a process and a simultaneous local request can receive 429.

For a production deployment use a persistent Python 3.12 host. A starting budget for one interactive user is four CPU cores and 16 GB RAM for the combined editor services. GPU acceleration is optional. Install a GPU-enabled llama-cpp-python build matching the host instead of the Windows CPU wheel when offloading. Install backend/requirements.txt and the assistant, photo and voice dependencies and models described above. Keep backend/targets.json and frontend/targets.json in sync when changing object IDs. Run python -m uvicorn main:app --host 127.0.0.1 --port 8000 --workers 1 from backend behind an HTTPS reverse proxy. Each worker loads another model copy. Configure authentication, rate limits, request size limits, no-store response headers and timeouts that allow for model inference. Keep credentials on the server.

### Vercel production projects

When the server planner is unavailable, the photo assistant tries built-in commands first. For an unrecognized request the user can choose **Download Qwen & retry**. This downloads [Qwen2.5-0.5B-Instruct Q4_0](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF) from Hugging Face (429 MB), checks its SHA-256 digest, and caches it in browser storage when possible. The browser runs inference with WebAssembly. The small model selects one of a limited set of edits or advice topics. It can misinterpret prompts. Review the preview before applying. Server-dependent tools such as hair extension still need the photo API. The server planner receives the request first, even when the browser model is cached. Clear the site's stored data to remove the cached model.

The default backend/requirements.txt includes FastAPI, photo inference packages and the HTTP language client. For a hosted language model, set LLM_PROVIDER=openai-compatible, LLM_ENDPOINT (full HTTPS chat completions URL), LLM_MODEL and, if needed, LLM_API_KEY in the backend project environment. Redeploy after changing them. Use an endpoint you control or have approved for receiving prompts and recent edit context. The example in backend/.env.example documents the process environment and is not loaded automatically. A localhost endpoint on Vercel cannot reach your laptop.

On a persistent Linux host, install the OS packages from backend/system-requirements.txt, then use Python 3.12 to install backend/full-requirements.txt and run backend/setup_models.py. This installs local llama.cpp and speech support and verifies the model downloads. Allow several GB of free space. Keep backend/models on persistent storage. Do not commit it. The Windows instructions above use this same full profile.

GET /api/health/dependencies checks module discovery, model files and FFmpeg tools. It does not test inference or contact any provider. On Vercel, absent bundled photo weights can be downloaded on demand to temporary storage. Qwen and Whisper require separate model setup. A remote-unverified response from /api/ai/health requires a real edit to confirm connectivity. If the planner is offline the browser attempts supported commands locally and labels the fallback. Subject detection, inpainting and other server operations still need the corresponding backend.

- **PixMixa UI** uses the frontend root, Vite, `npm run build` and `dist`. API requests go directly to `http://localhost:8000` in development and `https://pixmixa-api.vercel.app` in production; override the origin with `VITE_API_BASE_URL` if needed. The API allows requests from the local editor and `https://pixmixa.vercel.app`. `frontend/vercel.json` provides editor-route fallbacks only.
- Verify `https://pixmixa-api.vercel.app/api/health` and `/api/health/dependencies`. Check `/api/ai/health` separately. A healthy HTTP server does not guarantee the models or FFmpeg are available. Use the persistent host setup above for full inference and large media processing.


### Browser checks

Run both servers and use Edge with playwright-core available to Node. Set PLAYWRIGHT_MODULE to its absolute path if installed separately. Set STUDIO_URL if the frontend uses a different address. The AI tests use the [Ultralytics street photo](https://github.com/ultralytics/ultralytics/blob/main/ultralytics/assets/bus.jpg) and [scikit-image rocket photo](https://github.com/scikit-image/scikit-image/blob/v0.24.0/skimage/data/rocket.jpg) at original size. Supply the local paths in this order.

```powershell
node llm.test.cjs
node assistant.test.cjs bus.jpg
node --test frontend/photoAdvice.test.mjs
node coach.test.cjs bus.jpg # optionally append a landscape rocket.jpg to test sky edits and rotation
node caption.test.cjs bus.jpg
node selection.test.cjs bus.jpg
node hair.test.cjs bus.jpg
node background.test.cjs bus.jpg
node photo.test.cjs bus.jpg
node retouch.test.cjs bus.jpg rocket.jpg
node studio.test.cjs
```

## Local background music

Choose a video, then upload or drag in an MP3, WAV, M4A or AAC file up to 1 GiB. Preview the selection with the video and choose **Done**. Audio added before a video goes straight into the mixer. There are no external music services or credentials. Raw AAC is wrapped in a seekable M4A container by local FFmpeg without re-encoding. Browser playback requires a supported audio codec.

### Mixing

- Original audio starts at 100% and added music at 35%. Adjust them independently or mute the original in the audio mixer.
- Drag each waveform to position the clip on the edited video clock. In **Trim, timing & volume**, adjust the source range, video start, fades in seconds, and volume. Click the filmstrip and use **Split at playhead** to make independent clips. Replace keeps the clip's position and volume.
- Up to 12 music inputs and 24 clips can be mixed. Music stays at its edited timeline position when you cut video. Export stops at the video endpoint and applies fade-out to the audible portion. Video undo and redo affect video edits only.
- Waveforms are generated on the local FastAPI server. The browser sends selected audio for waveform processing and again for final export.

## Edit a clip

1. Choose an MP4 or MOV up to 5 GiB. Leave audio empty to keep the original sound, or add background music.
2. Click or scrub the filmstrip to seek. Pause and use **Set start** and **Set end**, drag the purple handles, or type times in seconds. **Preview selection** plays just the highlighted range.
3. **Trim** keeps the selection. **Cut** removes it and joins the remaining clips. Repeat on the updated timeline (up to 32 internal cuts). Use **Undo** and **Redo** or Ctrl+Z and Ctrl+Shift+Z. Only applied video edits are exported.
4. Choose the background audio range and volume if needed. Play the timeline to hear the edit. Background music plays across video cuts and stops at the video endpoint. Timeline controls require browser-readable metadata. Some MOV codecs only play after export.
5. Optionally choose **Video compression**. Balanced limits the long edge to 1920 pixels and Small file to 1280 pixels. Both lower audio bitrate and preserve aspect ratio. Leave compression off for the original resolution. You can compress a video without editing it.
6. Select **Export MP4**. The finished file downloads automatically. Preview the result, select **Download again** for another copy, or go **Back to editing**.

## Implementation

- frontend/src.jsx handles file selection, playback, volume and download. Run `npm run build` in frontend to produce dist. A deployed frontend needs a reverse proxy for /api.
- backend/main.py accepts multipart POST /api/replace with video, audio and volume (0–2, default 1). It checks extensions and sizes, isolates each request in a temporary directory and removes it after the response.
- backend/media.py probes media, mixes original and added audio with FFmpeg, and exports stereo AAC in MP4. It attempts stream copy for untrimmed common 8-bit 4:2:0 H.264 sources and otherwise encodes H.264 for browser playback.
- For future AI features, add an audio processor in backend that takes a source path and writes a new track into the request folder. Pass that track into replace_audio. For slow models use a job queue and status endpoint.

Designed for trusted local use. Server size checks happen after multipart parsing. Before public deployment enforce body limits upstream, isolate media workers and limit concurrent jobs.

## Timeline tests

Run `node --test frontend/clips.test.mjs frontend/music.test.mjs` from the project root.

## Integration test

With FFmpeg and ffprobe on PATH, run in backend:

```powershell
.\.venv\Scripts\python.exe -m pip install httpx
.\.venv\Scripts\python.exe -m unittest -v
```

The test generates synthetic clips and checks both export paths, output codecs, duration, gain, silence padding and invalid requests.
