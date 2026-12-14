# 재현·재배포

## 보드 없는 디지털 트윈

저장소 전체를 복사해 정적 HTTP/HTTPS 호스팅하면 루트 `index.html`과 상대 경로 `assets/`로 열립니다.
브로커·보드·계정 없이 페이지를 열면 수동 체험으로 시작합니다. 머리 자세 슬라이더와 WASD/이동 버튼으로 패널 반응을 확인합니다. 자동 회전과 별도의 시뮬레이션 시작/정지 버튼은 없습니다.
공개 URL은 https://junghunwoo.github.io/interactive-cave/ 로 유지합니다.

## 웹 수정·빌드

1. `web/`의 HTML/CSS/MJS를 수정합니다.
2. Node.js20 이상에서 루트의 `node tools/build-standalone.mjs`를 실행합니다.
3. 루트 `index.html`과 `assets/`가 갱신됩니다. 이 파일들을 함께 배포합니다.
4. `node tests/test_archive.mjs`로 기본 검사합니다. 선택적 브라우저 검사는 `npm ci` 후 `npm run test:browser`입니다.

MQTT.js5.16.0은 저장소에 포함되어 런타임 CDN 접속이 필요 없습니다. Playwright1.57.0은 개발 검사에만 사용합니다.
경로 대소문자를 유지하고, 숨김 `.nojekyll` 및 `.gitignore`도 보존합니다.
디지털 트윈 지역 데이터는 루트 `assets/sasaek/`에 있습니다. 모듈 페이지도 같은 자료를 상대 경로로 읽으며 지역 데이터 재생성은 [SPZ 시험 안내](spz-pilot.md)를 따릅니다.

## ESP32 코드

기존 MicroPython이 설치된 ESP32-S3에서 시험했습니다. 기판에 맞는 MicroPython이 이미 있으면 플래시 초기화부터 하지 않습니다.
`firmware/`의7개 `.py`가 한 묶음이며 `main.py`가 진입점입니다.
다른 보드에 임의 업로드하지 말고 실제 포트·배선·I2C 주소를 확인합니다. 업로드 전 기존 코드를 백업합니다.

선택 도구를 쓸 경우 Python 환경에 `tools/requirements.txt`의 고정 버전을 설치합니다.
`python tools/install_firmware.py --port COM6`는 보드 파일을 먼저 읽어 백업하고 펌웨어를 복사·대조합니다.
이 명령은 실제 기기를 변경하므로 설치가 필요한 경우에만 실행합니다. 일반 사용은 웹의 두 연결 버튼이면 됩니다.

## 선택적인 이전 중계 경로

`python tools/cave_mqtt_bridge.py --port COM6`는 기존 Python 중계 경로입니다. 일반 웹 사용에는 필요 없습니다.
같은 COM 포트에 웹 USB와 Python을 동시에 연결하지 않습니다. 비밀번호는 프롬프트/페이지에 입력하며 저장소에 넣지 않습니다.

## 검증 범위

브라우저 USB·MQTT 왕복, 시간 제한·끊김·정지 처리는 모의 장치와 실제 브라우저로 검사했습니다.
실제 보드에서 MPU 추적 진입과 PCA OFF를 확인했고, 제작자는 전체 과정과 실제 동작 시연 영상을 제공했습니다. 원본은 루트 `demo.html`에서 재생할 수 있습니다.
상태 확인과 소프트웨어 시뮬레이션을 모터 위치 실측으로 해석하지 않습니다.
