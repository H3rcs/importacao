# Veículos vistos de cima (Situação dos BOXs)

Imagens dos veículos da Bartofil vistos de cima, com a marca no teto, usadas na emulação das docas
(Situação de Carga > Boxes e pátio > Situação dos BOXs), na gaveta do box, na fila do pátio e nos
tipos de veículo do formulário de registro.

- **Geradas com o Gemini** (IA do Google) a partir de uma descrição de cada tipo; depois recortadas,
  com o fundo transparente, e reduzidas para 200 px de largura em WebP.
- Cabine **em cima** e traseira **embaixo**: na tela o pátio fica acima da parede das docas, então o
  veículo aparece de ré, com a traseira encostada na porta, sem girar.
- Todas com a mesma largura: o comprimento (a altura da imagem) é o do veículo. A tela usa a proporção
  de cada imagem.

| Arquivo            | Tipo no GSL          |
|--------------------|----------------------|
| `carreta.webp`     | Carreta (reboque longo) |
| `truck.webp`       | Truck (e "Outro", com um "?") |
| `toco.webp`        | Toco                 |
| `tresquartos.webp` | 3/4 (médio)          |
| `vuc.webp`         | VUC                  |
| `fiorino.webp`     | Leve (Fiat Fiorino)  |

Para trocar ou acrescentar uma imagem, salve o `.webp` nesta pasta (mesmo nome, 200 px de largura,
fundo transparente, cabine em cima) e rode:

    node ferramentas/embutir-veiculos.js

Isso regrava `GSL/CargaVeiculos.html` (as imagens em texto, só dados), que vai para o projeto do Apps
Script como os outros arquivos. A tela só pede esse arquivo quando a vista dos boxes abre e guarda a
cópia na sessão do navegador. Um nome novo de imagem precisa entrar em `CG_CAM_IMG` (Carga.html).
