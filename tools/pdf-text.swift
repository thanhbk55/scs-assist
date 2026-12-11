import Foundation
import PDFKit
// Usage: swift pdftext.swift <in.pdf> <outDir>  → one UTF-8 text file per page
let args = CommandLine.arguments
guard args.count == 3, let doc = PDFDocument(url: URL(fileURLWithPath: args[1])) else { print("cannot open"); exit(1) }
let out = URL(fileURLWithPath: args[2])
try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
for i in 0..<doc.pageCount {
  let text = doc.page(at: i)?.string ?? ""
  try? text.write(to: out.appendingPathComponent(String(format: "p%03d.txt", i + 1)), atomically: true, encoding: .utf8)
}
print("pages:", doc.pageCount)
