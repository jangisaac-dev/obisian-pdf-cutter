# PDF Slide Image Inserter

Obsidian 데스크톱용 플러그인입니다.  
Vault 안의 PDF 파일을 선택하면 **모든 페이지를 PNG 이미지로 저장**한 뒤, 현재 편집 중인 노트 커서 위치에 `![[...]]` 형식으로 자동 삽입합니다.

## 핵심 동작

1. 명령 실행: `Insert PDF (Choose Pages as Images)` 또는 `Insert PDF (Selected Pages as Images)`
2. PDF 파일 선택 (Vault 내 PDF 목록)
3. 선택 페이지 입력 가능: `1,3,5-7` 형식, 비워두면 전체 페이지
4. 선택한 페이지를 PNG로 변환/저장
5. 현재 노트에 이미지 임베드 일괄 삽입

## 설정

- `Render DPI`: 이미지 품질(기본 300)
- `Parallel render count`: 동시에 처리할 페이지 수(기본 2, 범위 1~8)
- `Save subfolder`: 비워두면 Obsidian 기본 첨부 폴더 규칙 사용, 값을 입력하면 현재 노트 폴더 기준 `입력폴더/PDF파일명/` 하위에 저장
- `Filename pattern`: `{pdfBase}`, `{page}`, `{page3}` 토큰 지원
- `Blank line between images`: 이미지 사이 빈 줄 삽입 여부(기본 켜짐)
- `Quick shortcut`: 설정창의 `단축키 캡처` 버튼을 눌러 실제 키 조합으로 지정
- `Render intent`: `Auto`(권장), `Display`, `Print`
- `External render`: `Auto`(권장), `Force`, `Off`
- `Compatibility render mode`: 글자 일그러짐/중간 아티팩트 대응용 호환 렌더(기본 켜짐, 처리 시간 증가 가능)

## 품질 이슈 점검

- 특정 페이지에서 글자가 깨지거나 중간 줄이 일그러져 보이면 `Compatibility render mode`가 켜져 있는지 확인하세요.
- 텍스트가 누락되면 `Render intent`를 `Auto`(또는 `Display`)로 두고 다시 변환해 보세요.
- `External render = Auto`는 Poppler(pdftoppm/pdftocairo)를 우선 사용하고, 외부 렌더가 실패할 때만 PDF.js로 돌아갑니다.
- Finder Quick Action/OwlOCR 기준으로 OCR 정확도가 중요하면 `External render`를 `Auto` 또는 `Force`로 두는 것을 권장합니다.
- 여전히 문제가 있으면 `Render DPI`를 300 → 240 또는 200으로 낮춰 재시도해 보세요.
- 원본 PDF 자체의 폰트 임베딩 문제인 경우, 다른 PDF 뷰어에서 먼저 같은 페이지가 정상 렌더되는지 확인하는 것이 좋습니다.

## 비고

- 기본 실행 명령과 리본 버튼은 페이지 입력창을 먼저 열고, 빈 입력이면 전체 페이지를 삽입합니다.
- 선택 페이지 명령에서는 `1,3,5-7` 형식을 지원하며, 빈 입력은 전체 페이지로 처리합니다.
- 이후 페이지 정리는 노트에서 직접 삭제하여 관리하시면 됩니다.
- `manifest.json`에서 `isDesktopOnly: true`로 설정되어 있습니다.
- 외부 fallback은 `pdftoppm` 또는 `pdftocairo` 실행 파일이 시스템에 있을 때만 동작합니다.
