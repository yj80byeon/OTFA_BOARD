// 참고폴더/index.html의 script.js와 동일한 설정으로 파티클 배경을 그립니다.
//
// 참고폴더 스크립트의 오타 키(inteactivity, detectsOn, onHover, Animation, corlor)는
// particles.js가 인식하지 못해 무시되며, 해당 항목에는 라이브러리 기본값이 적용됩니다.
// 실제 참고폴더 효과와 완전히 동일하도록 유효한 키만 남겼습니다.
// 적용되는 기본값:
//   - 마우스 호버: grab 모드 (커서 주위 100px 이내 파티클과 선으로 연결)
//   - 마우스 클릭: push 모드 (파티클 4개 생성)
//   - 투명도 애니메이션: 비활성 (파티클별 랜덤 투명도 유지)
(() => {
  const container = document.getElementById('particles');
  if (!container || typeof window.particlesJS !== 'function') {
    return;
  }

  window.particlesJS('particles', {
    particles: {
      number: {
        value: 100,
        density: {
          enable: true,
          value_area: 800,
        },
      },
      color: {
        value: '#ffffff',
      },
      shape: {
        type: 'circle',
        stroke: {
          width: 0,
          color: '#000000',
        },
      },
      opacity: {
        value: 0.8,
        random: true,
      },
      size: {
        value: 3,
        random: true,
      },
      line_linked: {
        enable: true,
        distance: 120,
        color: '#ffffff',
        opacity: 0.4,
        width: 1,
      },
      move: {
        enable: true,
        speed: 2,
        direction: 'none',
        random: true,
        straight: false,
        out_mode: 'out',
        bounce: false,
      },
    },
    retina_detect: true,
  });
})();
