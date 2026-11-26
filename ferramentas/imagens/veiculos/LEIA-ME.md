# Veículos vistos de cima (Situação dos BOXs)

Imagens dos caminhões da Bartofil vistos de cima, com a marca no teto, usadas na emulação das docas
(Situação de Carga > Boxes e pátio > Situação dos BOXs) e nos tipos de veículo do formulário.

- **Geradas com o Gemini** (IA do Google) a partir de uma descrição de cada tipo; depois recortadas,
  com o fundo transparente, e reduzidas para 200 px de largura em WebP.
- Cabine **em cima** e traseira **embaixo**: na tela o pátio fica acima da parede das docas, então o
  caminhão aparece de ré, com a traseira encostada na porta, sem girar.
- `carreta.webp`, `truck.webp`, `toco.webp`, `tresquartos.webp` (3/4), `vuc.webp`.
  O Leve (Fiat Fiorino) usa por enquanto um desenho da própria tela; quando chegar, salve como
  `fiorino.webp` nesta pasta.

Depois de trocar ou acrescentar uma imagem:

    node ferramentas/embutir-veiculos.js

Isso regrava `GSL/CargaVeiculos.html` (as imagens em texto, só dados), que vai para o projeto do Apps
Script como os outros arquivos. A tela só pede esse arquivo quando a vista dos boxes abre.
