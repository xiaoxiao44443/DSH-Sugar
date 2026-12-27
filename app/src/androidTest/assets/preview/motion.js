const ctx = document.querySelector('canvas').getContext('2d');
function drawFrame(t) {
  ctx.clearRect(0, 0, 120, 40);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(16 + t * 88, 20, 10, 0, Math.PI * 2);
  ctx.fill();
}
drawFrame(0);
document.querySelector('button').onclick = () => {
  document.body.className = 'evening';
  document.querySelector('h1').textContent = 'Evening';
  console.log('scene changed');
  requestAnimationFrame(() => drawFrame(1));
};
