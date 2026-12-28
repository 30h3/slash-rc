import AVFoundation
import CoreGraphics
import ImageIO

// A film that plays, for what the tool may send:   film <file.mp4> <seconds> <picture> [sound]
// It moves down over the picture. With `sound` it has a track with silence.
let file = URL(fileURLWithPath: CommandLine.arguments[1]), seconds = Double(CommandLine.arguments[2])!, hasSound = CommandLine.arguments.count > 4
let picture = CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithURL(URL(fileURLWithPath: CommandLine.arguments[3]) as CFURL, nil)!, 0, nil)!
let width = 640, height = 400, rate: Int32 = 20
let out = try AVAssetWriter(outputURL: file, fileType: .mp4), frames = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height])
let screen = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: frames, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB, kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height])
let sound = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 1])
out.add(frames)
if hasSound { out.add(sound) }
out.startWriting()
out.startSession(atSourceTime: .zero)

if hasSound { // first, because the writer takes no more pictures than there is sound for
  var how = AudioStreamBasicDescription(mSampleRate: 44100, mFormatID: kAudioFormatLinearPCM, mFormatFlags: kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked, mBytesPerPacket: 2, mFramesPerPacket: 1, mBytesPerFrame: 2, mChannelsPerFrame: 1, mBitsPerChannel: 16, mReserved: 0)
  var format: CMAudioFormatDescription?, block: CMBlockBuffer?, some: CMSampleBuffer?
  let many = Int(44100 * seconds)
  CMAudioFormatDescriptionCreate(allocator: nil, asbd: &how, layoutSize: 0, layout: nil, magicCookieSize: 0, magicCookie: nil, extensions: nil, formatDescriptionOut: &format)
  CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: many * 2, blockAllocator: nil, customBlockSource: nil, offsetToData: 0, dataLength: many * 2, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block)
  CMBlockBufferFillDataBytes(with: 0, blockBuffer: block!, offsetIntoDestination: 0, dataLength: many * 2)
  CMAudioSampleBufferCreateReadyWithPacketDescriptions(allocator: nil, dataBuffer: block!, formatDescription: format!, sampleCount: many, presentationTimeStamp: .zero, packetDescriptions: nil, sampleBufferOut: &some)
  while !sound.isReadyForMoreMediaData { usleep(1000) }
  sound.append(some!)
  sound.markAsFinished()
}

let all = Int(seconds * Double(rate)), high = CGFloat(width) * CGFloat(picture.height) / CGFloat(picture.width)
for i in 0..<all {
  while !frames.isReadyForMoreMediaData { usleep(1000) }
  var made: CVPixelBuffer?
  CVPixelBufferPoolCreatePixelBuffer(nil, screen.pixelBufferPool!, &made)
  CVPixelBufferLockBaseAddress(made!, [])
  let paper = CGContext(data: CVPixelBufferGetBaseAddress(made!), width: width, height: height, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(made!), space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue)!
  paper.draw(picture, in: CGRect(x: 0, y: CGFloat(height) - high + (high - CGFloat(height)) * CGFloat(i) / CGFloat(max(1, all - 1)), width: CGFloat(width), height: high))
  CVPixelBufferUnlockBaseAddress(made!, [])
  screen.append(made!, withPresentationTime: CMTime(value: Int64(i), timescale: rate))
}
frames.markAsFinished()
let over = DispatchSemaphore(value: 0)
out.finishWriting { over.signal() }
over.wait()
exit(out.status == .completed ? 0 : 1)
