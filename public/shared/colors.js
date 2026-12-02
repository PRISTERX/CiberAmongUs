// Paleta de robots compartida entre el servidor y el navegador.
// El servidor elige el primer color libre para cada jugador nuevo,
// así cada robot que entra a la sala estrena un color distinto.
(function (root, factory) {
  const colors = factory();
  if (typeof module === 'object' && module.exports) module.exports = colors;
  else root.ROBOT_COLORS = colors;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  return [
    { name: 'Rojo neón', hex: '#ff1744' },
    { name: 'Azul neón', hex: '#2979ff' },
    { name: 'Verde neón', hex: '#00f5a0' },
    { name: 'Amarillo neón', hex: '#ffe600' },
    { name: 'Naranja neón', hex: '#ff7a00' },
    { name: 'Morado neón', hex: '#b56cff' },
  ];
});
