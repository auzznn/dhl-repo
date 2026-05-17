const form = document.getElementById('loginForm');

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const username = document.getElementById('username').value.trim();
  const role = document.getElementById('role').value;

  if (!username) {
    alert('Name is required.');
    return;
  }

  localStorage.setItem('incidentDeskUser', JSON.stringify({ username, role }));
  window.location.href = '/app.html';
});
