/* =========================================================
 * 앱 설정
 * - 앱(이 app 폴더)과 데이터 서버(server 폴더)는 서로 다른 프로그램입니다.
 * - 데이터 서버를 다른 PC(서버용 PC)로 옮기면 apiBaseUrl만 바꾸면 됩니다.
 * ========================================================= */

const API_CONFIG = {
  // 데이터를 어디서 받을지
  //  - 'server' : 데이터 서버(server 폴더)에 요청 (PC에서 실행.bat으로 켤 때)
  //  - 'static' : 앱과 함께 올려 둔 JSON·음성 파일을 그대로 읽음 (GitHub Pages 같은 정적 호스팅)
  //  - 'auto'   : 주소가 *.github.io 이면 static, 아니면 server
  //  주소 뒤에 ?mode=static 또는 ?mode=server 를 붙이면 그때만 강제로 바꿀 수 있어요.
  dataMode: 'static',
  // 정적 모드에서 데이터 폴더 위치 (index.html 기준 상대 경로 또는 전체 주소)
  staticBaseUrl: 'data',

  // 데이터 서버 주소.
  //  - 지금: 앱을 연 PC와 같은 PC의 8100번 포트
  //  - 나중 예: 'https://data.내앱주소.com/api/v1'  또는  'http://192.168.0.50:8100/api/v1'
  apiBaseUrl: `${location.protocol}//${location.hostname || 'localhost'}:8100/api/v1`,

  // 받은 데이터를 기기에 저장해 두고, version이 같으면 다시 받지 않음
  useCache: true,

  // 앱이 켜질 때 데이터 서버 연결을 몇 번까지 다시 시도할지 (서버가 늦게 켜지는 경우 대비)
  connectRetries: 12,
  connectRetryDelayMs: 1000,

  // 개별 요청이 일시적으로 실패할 때 자동으로 다시 시도하는 횟수와 간격
  // (가끔 데이터를 못 불러오던 문제 대응 — 새로고침 없이 스스로 복구)
  requestRetries: 3,
  requestRetryDelayMs: 350,
  requestTimeoutMs: 8000,     // 한 요청이 이 시간 안에 응답 없으면 끊고 다시 시도

  // 서버 응답이 느린 상황을 흉내 내는 테스트용 지연(ms). 0이면 끔
  simulateLatencyMs: 0,
};

// 게임 규칙 (듀오링고식 보상·제한)
const RULES = {
  maxHearts: 5,            // 시간이 지나며 재충전되는 상한 (하트가 이보다 적을 때만 시간으로 채워짐)
  heartCap: 15,            // 하트로 쌓아 둘 수 있는 절대 상한 (복습·연습으로 얻어 모을 수 있는 최대)
  heartRefillMinutes: 30,  // 하트 1개가 다시 차는 시간
  xpLesson: 10,            // 레슨 완료 XP
  xpQuiz: 15,              // 단원 평가·모의고사 완료 XP
  xpPerfectBonus: 5,       // 한 번도 안 틀리면 보너스
  xpPractice: 5,
  xpMedia: 8,              // 쉬어 가는 레슨(토막 강의·이야기·라디오) 완료 XP           // 복습/연습 완료 XP (+ 하트 1개)
  xpCourseComplete: 50,    // 과목 이수 보너스
  dailyGoalXp: 30,         // 하루 목표 XP
  practiceSize: 8,         // 랜덤 연습 문제 수
  reviewSize: 10,          // 오답 복습 한 번에 푸는 문제 수
};

// 브라우저 안 파이썬 실행기 (Pyodide)
const PY_CONFIG = {
  // Pyodide 파일 위치 (index.html 기준). 앱과 함께 올려 두어 인터넷 CDN 없이도 동작해요.
  //  Pyodide 공식 CDN 주소로 바꿀 수도 있어요 (파일 버전과 같은 버전의 주소여야 해요)
  indexURL: 'vendor/pyodide/',
  timeoutMs: 6000,         // 한 번 실행의 시간 제한 (넘으면 무한 반복으로 보고 멈춤)
};
