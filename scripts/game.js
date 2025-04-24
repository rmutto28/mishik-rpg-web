
const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");

let x = 50, y = 50;
const personagem = new Image();
personagem.src = "images/char_humano.png";

personagem.onload = function () {
    draw();
    window.addEventListener("keydown", move);
};

function move(e) {
    switch (e.key) {
        case "ArrowUp": y -= 10; break;
        case "ArrowDown": y += 10; break;
        case "ArrowLeft": x -= 10; break;
        case "ArrowRight": x += 10; break;
    }
    draw();
}

function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(personagem, x, y, 48, 48);
}
