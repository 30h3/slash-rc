import Foundation
import Vision

// What is written in a picture, line by line, for a test that has to know where the letters are and not only which:  read <picture.png>
// The quick way of reading, on the processor alone: the other one needs hardware that a computer without a screen may not lend.
let request = VNRecognizeTextRequest()
request.recognitionLevel = .fast
request.usesCPUOnly = true
request.usesLanguageCorrection = false
request.recognitionLanguages = ["en-US"]
try VNImageRequestHandler(url: URL(fileURLWithPath: CommandLine.arguments[1])).perform([request])
for line in request.results ?? [] { print(line.topCandidates(1).first?.string ?? "") }
