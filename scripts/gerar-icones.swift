// Gera os 6 estilos de ícone da Bancada (Ajustes → Ícone da Bancada) a partir do logo oficial.
// Uso (na raiz do repositório):  swift scripts/gerar-icones.swift
// REGRA: o logo NUNCA é redesenhado, recolorido nem distorcido — só é escalado por igual, centralizado e posto sobre
// fundo/forma. O brilho/halo é uma sombra branca difusa desenhada ATRÁS do logo.
import AppKit
import CoreGraphics

let fonte = "build/Bancada.icon/Assets/logo.png"
let saida = "app/renderer/assets/icones"
let tela: CGFloat = 1024

// área do conteúdo do logo dentro do PNG de 1254×1254 (medida; origem no canto de cima)
let conteudo = CGRect(x: 88, y: 100, width: 1002, height: 1096)
let lado: CGFloat = 1254

guard let src = NSImage(contentsOfFile: fonte),
      let logo = src.cgImage(forProposedRect: nil, context: nil, hints: nil) else { fputs("sem \(fonte)\n", stderr); exit(1) }

enum Forma { case quadrado, circulo, nenhuma }

func gerar(_ nome: String, forma: Forma, fundo: CGColor?, sombraForma: Bool, logoMax: CGFloat, halo: CGFloat, haloAlpha: CGFloat) {
  let cs = CGColorSpaceCreateDeviceRGB()
  guard let ctx = CGContext(data: nil, width: Int(tela), height: Int(tela), bitsPerComponent: 8, bytesPerRow: 0, space: cs,
                            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { exit(1) }
  ctx.interpolationQuality = .high
  ctx.setAllowsAntialiasing(true)
  // forma: ocupa ~92% da tela (sobra margem para a sombra, como nos ícones do Dock)
  let f: CGFloat = 940
  let area = CGRect(x: (tela - f) / 2, y: (tela - f) / 2, width: f, height: f)
  var caminho: CGPath? = nil
  switch forma {
  case .quadrado: caminho = CGPath(roundedRect: area, cornerWidth: f * 0.22, cornerHeight: f * 0.22, transform: nil)
  case .circulo: caminho = CGPath(ellipseIn: area, transform: nil)
  case .nenhuma: break
  }
  if let c = caminho, let cor = fundo {
    ctx.saveGState()
    if sombraForma { ctx.setShadow(offset: CGSize(width: 0, height: -10), blur: 26, color: CGColor(gray: 0, alpha: 0.28)) }
    ctx.addPath(c); ctx.setFillColor(cor); ctx.fillPath()
    ctx.restoreGState()
  }
  // logo: escala única (proporção intacta), centrado pelo CONTEÚDO (não pelo PNG inteiro)
  let base: CGFloat = forma == .nenhuma ? tela : f
  let escala = (base * logoMax) / max(conteudo.width, conteudo.height)
  let w = lado * escala
  let cx = conteudo.midX * escala, cy = (lado - conteudo.midY) * escala     // centro do conteúdo, já com o eixo y de baixo
  let dest = CGRect(x: tela / 2 - cx, y: tela / 2 - cy, width: w, height: w)
  if halo > 0 {
    // brilho claro difuso ATRÁS do logo (a sombra branca do próprio desenho, em 2 raios) — o logo vai por cima, intacto
    if let c = caminho { ctx.saveGState(); ctx.addPath(c); ctx.clip() }
    for (raio, a) in [(halo, haloAlpha), (halo * 0.45, haloAlpha)] {
      ctx.saveGState()
      ctx.setShadow(offset: .zero, blur: raio, color: CGColor(gray: 1, alpha: a))
      ctx.draw(logo, in: dest)
      ctx.restoreGState()
    }
    if caminho != nil { ctx.restoreGState() }
  }
  ctx.draw(logo, in: dest)
  guard let img = ctx.makeImage() else { exit(1) }
  let rep = NSBitmapImageRep(cgImage: img)
  guard let png = rep.representation(using: .png, properties: [:]) else { exit(1) }
  try? png.write(to: URL(fileURLWithPath: "\(saida)/\(nome).png"))
  print("ok \(nome).png")
}

let preto = CGColor(red: 10 / 255, green: 10 / 255, blue: 12 / 255, alpha: 1)
let branco = CGColor(gray: 1, alpha: 1)
try? FileManager.default.createDirectory(atPath: saida, withIntermediateDirectories: true)
gerar("preto-quadrado", forma: .quadrado, fundo: preto, sombraForma: true, logoMax: 0.78, halo: 34, haloAlpha: 0.55)
gerar("preto-circulo", forma: .circulo, fundo: preto, sombraForma: true, logoMax: 0.66, halo: 34, haloAlpha: 0.55)
gerar("branco-quadrado", forma: .quadrado, fundo: branco, sombraForma: true, logoMax: 0.78, halo: 0, haloAlpha: 0)
gerar("branco-circulo", forma: .circulo, fundo: branco, sombraForma: true, logoMax: 0.66, halo: 0, haloAlpha: 0)
gerar("transparente", forma: .nenhuma, fundo: nil, sombraForma: false, logoMax: 0.90, halo: 0, haloAlpha: 0)
gerar("transparente-contorno", forma: .nenhuma, fundo: nil, sombraForma: false, logoMax: 0.82, halo: 70, haloAlpha: 0.45)
