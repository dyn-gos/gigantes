// Dibujo de cada categoría. Las escribe el docente en su Excel con sus palabras, así que se reconocen por la raíz, en español o en inglés.
// Gana la primera que coincida: las más concretas van antes («Historia del arte» es arte; «Filosofía de la ciencia», filosofía).
const TEMAS = [
  ['otra', /educacion fisica|physical education|deport|\bsport|martial/],
  ['astronomia', /\bastro|cosmolog|\bespaci|\bspace/], ['musica', /music|\bopera\b|composit/], ['literatura', /litera|poes|poet|novel|escrit|writ|lengua|language|teatro|theat|periodis|journal|filolog|philolog|linguis/],
  ['arte', /\barte?s?\b|\bartis|pintur|paint|escultur|sculpt|dibujo|\bcine\b|film|fotograf|photog|danza|dance|disen|design/],
  ['filosofia', /filosof|philosop|\bestetica|\baesthet|\betica\b|\bethic|\blogica?\b|arquitect|architect|religi|teolog|theolog|mitolog|mytholog/],
  ['medicina', /medic|salud|health|enfermer|nurs|farmac|pharmac|cirug|surg|psicolog|psycholog|psiquiatr|psychiatr|anatom|veterin/],
  ['economia', /econom|empres|business|finan|comerci|contab|account/], ['derecho', /derech|\blaw|juridic|legal|politic|justic/],
  ['quimica', /quimic|chemi/], ['biologia', /biolog|genetic|botanic|botany|zoolog|ecolog|natural|medio ?ambient|environment|evoluc|evolut|microb/],
  ['geologia', /geolog|geofisic|geophys|earth scien|ciencias de la tierra|paleont|palaeont|mineral|volcan|sismo|seismo/], ['geografia', /geograf|geograph|oceanograf|oceanograph|explora|explore|viaj|travel|cartog/],
  ['tecnologia', /tecnolog|technolog|informatic|inteligencia artificial|artificial intell|cibernet|cybernet|comput|ingenier|engineer|robot|invent|program|electron|industr/],
  ['fisica', /fisic|physic|mecanic|mechanic|\boptic|dinamica|dynamic|electric|magnet/], ['matematicas', /matem|mathem|aritmet|arithmet|topolog|maths?\b|algebra|geometr|estadist|statist|calcul/],
  ['historia', /histor|arqueol|archaeol|archeol|antropol|anthropol|social|sociolog|human/]
];
export function tema(name) {
  const s = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  return s ? (TEMAS.find(([, re]) => re.test(s)) || ['otra'])[0] : '';
}
