# PDF Slide Image Inserter

Obsidian 데스크톱에서 Vault 안의 PDF 페이지를 PNG 이미지로 추출한 뒤, 현재 편집 중인 노트에 `![[...]]` 형식으로 한 번에 삽입해 주는 플러그인입니다.

강의 자료, 발표 슬라이드, 스캔 문서처럼 **PDF를 페이지 단위 이미지로 옮겨서 정리해야 할 때** 빠르게 사용할 수 있습니다.

## 설치 방법

현재는 GitHub 릴리스를 통한 수동 설치 기준으로 배포합니다.

1. Obsidian Vault 안에서 `.obsidian/plugins/pdf-slide-image-inserter/` 폴더를 만듭니다.
2. [GitHub Releases](https://github.com/jangisaac-dev/obisian-pdf-cutter/releases)에서 최신 버전의 `main.js`, `manifest.json`, `styles.css`를 내려받습니다.
3. 내려받은 파일을 위 플러그인 폴더 안에 복사합니다.
4. Obsidian에서 `설정 → 커뮤니티 플러그인`으로 이동한 뒤 `PDF Slide Image Inserter`를 활성화합니다.

업데이트할 때도 같은 위치의 파일을 새 릴리스 자산으로 덮어쓰면 됩니다.

## 무엇을 할 수 있나요?

- Vault 안의 PDF 파일을 선택해서 페이지 이미지를 추출합니다.
- 전체 페이지 또는 일부 페이지만 골라서 삽입할 수 있습니다.
- 추출한 이미지를 현재 노트 커서 위치에 순서대로 임베드합니다.
- 렌더 품질, 저장 경로, 파일명 규칙, 병렬 처리 수 등을 설정에서 조절할 수 있습니다.
- 필요할 때 Poppler(`pdftoppm`, `pdftocairo`) 기반 외부 렌더를 사용해 렌더 품질 문제를 줄일 수 있습니다.

## 기본 사용 방법

플러그인을 설치한 뒤 아래 방법 중 하나로 실행하시면 됩니다.

- 명령어 팔레트: `Insert PDF (Choose Pages as Images)`
- 명령어 팔레트: `Insert PDF (Selected Pages as Images)`
- 리본 버튼: `Insert PDF (Choose Pages as Images)`

실행 흐름은 다음과 같습니다.

1. Vault 안의 PDF 파일을 선택합니다.
2. 페이지 범위를 입력합니다. 예: `1,3,5-7`
3. 비워 두면 전체 페이지를 대상으로 처리합니다.
4. 각 페이지를 PNG로 저장합니다.
5. 현재 노트 커서 위치에 이미지 임베드를 순서대로 삽입합니다.

## 설정

### 렌더 및 처리 속도

- `Render DPI`: 렌더 해상도입니다. 높을수록 선명하지만 처리 시간과 파일 크기가 커질 수 있습니다.
- `Parallel render count`: 동시에 처리할 페이지 수입니다. 기본값은 `2`, 범위는 `1~8`입니다.
- `Render intent`: `Auto`, `Display`, `Print` 중에서 선택할 수 있습니다.
- `Compatibility render mode`: 글자 깨짐이나 중간 아티팩트가 있을 때 사용할 호환 렌더 옵션입니다. 기본값은 켜짐입니다.

### 저장 방식

- `Save subfolder`: 비워 두면 Obsidian 기본 첨부 파일 규칙을 따릅니다. 값을 입력하면 현재 노트 폴더 기준 `입력폴더/PDF파일명/` 아래에 저장합니다.
- `Filename pattern`: `{pdfBase}`, `{page}`, `{page3}` 토큰을 지원합니다.
- `Blank line between images`: 이미지 임베드 사이에 빈 줄을 넣을지 결정합니다.

### 실행 편의 기능

- `Quick shortcut`: 설정 화면에서 키 조합을 직접 캡처해 빠른 실행 단축키로 저장할 수 있습니다.
- `External render`: `Auto`, `Force`, `Off`를 지원합니다. `Auto`는 외부 렌더 사용 가능 시 우선 사용하고, 상황에 따라 PDF.js 경로를 함께 활용합니다.

## 어떤 경우에 유용한가요?

- 강의안 PDF를 노트에 페이지별 이미지로 정리할 때
- 발표 자료를 Obsidian 문서 안에 순서대로 옮기고 싶을 때
- OCR이나 후속 주석 작업 전에 페이지 이미지를 먼저 추출해 둘 때
- 일부 페이지만 골라 요약 노트에 붙여 넣고 싶을 때

## 렌더 품질이 기대와 다를 때

- 글자가 깨지거나 중간 줄이 이상하게 보이면 `Compatibility render mode`가 켜져 있는지 확인해 보세요.
- 텍스트가 누락되면 `Render intent`를 `Auto` 또는 `Display`로 두고 다시 시도해 보세요.
- OCR 품질이 중요하면 `External render`를 `Auto` 또는 `Force`로 두는 편이 유리할 수 있습니다.
- 여전히 결과가 좋지 않으면 `Render DPI`를 `300 → 240 → 200` 순서로 낮춰 보세요.
- 원본 PDF의 폰트 임베딩 문제일 수도 있으니, 다른 PDF 뷰어에서도 같은 페이지가 정상적으로 보이는지 함께 확인해 보시는 것이 좋습니다.

## 외부 렌더에 대해

`External render`는 시스템에 `pdftoppm` 또는 `pdftocairo` 실행 파일이 있을 때만 동작합니다. 사용할 수 없는 환경에서는 플러그인이 내부 렌더 경로를 사용합니다.

## 참고

- 이 플러그인은 `manifest.json` 기준 `isDesktopOnly: true`로 설정된 **데스크톱 전용 플러그인**입니다.
- 페이지를 삽입한 뒤 노트 안에서 정리나 삭제는 직접 하시면 됩니다.
- 릴리스 자산은 `main.js`, `manifest.json`, `styles.css`, `versions.json` 기준으로 배포됩니다.
