import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from main import app
from voice import limit, slot


class VoiceTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch('accounts.authenticate'))
        self.enterContext(patch('accounts.report'))

    def post(self, data, language="en", mime="application/octet-stream"):
        with TestClient(app) as client:
            return client.post(
                "/api/voice/transcribe",
                params={"language": language},
                content=data,
                headers={"Content-Type": mime},
            )

    def test_invalid_recordings_are_rejected_before_inference(self):
        self.assertEqual(self.post(b"audio", mime="text/plain").status_code, 415)
        self.assertEqual(self.post(bytes(limit + 2)).status_code, 413)
        self.assertEqual(self.post(bytes(3201)).status_code, 422)
        self.assertEqual(self.post(b"").status_code, 422)
        self.assertEqual(self.post(bytes(3200), "invalid").status_code, 422)

    def test_browser_audio_validation(self):
        import io
        import wave
        from voice import upload_limit

        self.assertEqual(self.post(b"", mime="audio/webm").status_code, 422)
        self.assertEqual(self.post(b"invalid", mime="audio/mp4").status_code, 422)
        self.assertEqual(
            self.post(bytes(upload_limit + 1), mime="audio/ogg").status_code, 413
        )
        audio = io.BytesIO()
        with wave.open(audio, "wb") as wav:
            wav.setparams((2, 2, 48000, 0, "NONE", ""))
            wav.writeframes(bytes(48000 * 4))
        self.assertEqual(
            self.post(audio.getvalue(), mime="audio/wav").json(), {"text": ""}
        )
        self.assertFalse(slot.locked())

    def test_concurrent_requests_are_rejected(self):
        with slot:
            self.assertEqual(self.post(bytes(3200)).status_code, 429)

    def test_silent_recording_produces_no_instruction(self):
        try:
            import numpy
        except ImportError:
            self.skipTest("Optional speech dependencies are absent.")
        self.assertEqual(self.post(bytes(32000), "hi").json(), {"text": ""})
        self.assertEqual(self.post(b"\x64\x00" * 16000).json(), {"text": ""})
        self.assertFalse(slot.locked())

    @patch("voice.engine")
    def test_quiet_audio_reaches_voice_detector(self, engine):
        try:
            import numpy as np
        except ImportError:
            self.skipTest("Optional speech dependencies are absent.")
        recognize = engine.return_value.transcribe
        recognize.return_value = ([], None)
        samples = np.array([140, -140] * 8000, dtype="<i2")
        self.assertEqual(self.post(samples.tobytes()).json(), {"text": ""})
        self.assertTrue(recognize.call_args.kwargs["vad_filter"])
        self.assertAlmostEqual(float(recognize.call_args.args[0].max()), 0.3)
