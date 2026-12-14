# 편집 가능한 웹 원본

프로젝트 소개와 사용법은 [루트 README](../README.md)를 따른다.
이 폴더의 HTML/CSS/JS가 편집 원본이며, 루트의 `index.html`은 같은 코드를 포함한 배포용 단일 HTML이다.

루트에서 `node tools/build-standalone.mjs`를 실행하면 루트 HTML과 상대 경로 assets를 갱신한다.
`web/index.html`을 로컬 HTTP 서버로 열어 모듈 원본을 검사할 수도 있다.
MQTT.js 5.16.0은 `assets/vendor/`에 포함되어 있으며 런타임 CDN 다운로드를 요구하지 않는다.

보드 없이 시뮬레이션은 USB·MQTT·외부 모델 다운로드 없이 동작한다. 실물 연동은 HTTPS/localhost와 Web Serial 지원 브라우저를 사용한다.
