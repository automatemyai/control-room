// Voice dictation's engine (SPEC "Voice dictation"): one sound file in, its words out, on this Mac only.
//   dictate <file.wav>   → one JSON line on stdout: {"ok":true,"text":"…"} or {"ok":false,"error":"…"}; exit 0 or 1
// Apple's on-device SpeechAnalyzer + SpeechTranscriber (macOS 26+). Reads a file, never the microphone: the page
// records (renderer/dictate.js) and main hands the recording over (main/dictate.js). The language is the Mac's own,
// English (US) when the Mac's is not offered. A Mac without the language's model downloads it once (the system's own).
// Compiled by scripts/build-app.mjs into Contents/Helpers/dictate.
import Foundation
import Speech
import AVFAudio

func answer(_ obj: [String: Any], _ code: Int32) -> Never {
  let data = (try? JSONSerialization.data(withJSONObject: obj)) ?? Data("{\"ok\":false,\"error\":\"No answer.\"}".utf8)
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data("\n".utf8))
  exit(code)
}

@main struct Dictate {
  static func main() async {
    let args = CommandLine.arguments
    guard args.count == 2 else { answer(["ok": false, "error": "No recording was given."], 1) }
    guard SpeechTranscriber.isAvailable else { answer(["ok": false, "error": "This Mac has no on-device dictation."], 1) }
    var locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale.current)
    if locale == nil { locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: "en-US")) }
    guard let loc = locale else { answer(["ok": false, "error": "Dictation does not know this Mac's language."], 1) }
    let transcriber = SpeechTranscriber(locale: loc, preset: .transcription)
    do {
      if await AssetInventory.status(forModules: [transcriber]) != .installed,
         let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
        try await request.downloadAndInstall()
      }
      let file = try AVAudioFile(forReading: URL(fileURLWithPath: args[1]))
      let analyzer = SpeechAnalyzer(modules: [transcriber])
      async let collected: String = {
        var s = ""
        for try await r in transcriber.results { s += String(r.text.characters) }
        return s
      }()
      if let last = try await analyzer.analyzeSequence(from: file) {
        try await analyzer.finalizeAndFinish(through: last)
      } else {
        await analyzer.cancelAndFinishNow()
      }
      let text = try await collected
      answer(["ok": true, "text": text.trimmingCharacters(in: .whitespacesAndNewlines)], 0)
    } catch {
      answer(["ok": false, "error": "Dictation failed: \(error.localizedDescription)"], 1)
    }
  }
}
