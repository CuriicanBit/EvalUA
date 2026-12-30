import type { ModalidadInstancia } from '../types';

export interface Terminologia {
  modalidad: ModalidadInstancia;
  modalidadLabel: string;
  institucionTipo: string;
  adminPanelSubtitulo: string;
  // Entidades jerárquicas
  sede: string;
  sedes: string;
  sedePlaceholder: string;
  campus: string;
  campusPlural: string;
  campusPlaceholder: string;
  facultad: string;
  facultades: string;
  facultadPlaceholder: string;
  carrera: string;
  carreras: string;
  carreraPlaceholder: string;
  asignatura: string;
  asignaturas: string;
  asignaturaPlaceholder: string;
  seccion: string;
  seccionPlaceholder: string;
  docente: string;
  docentes: string;
  alumno: string;
  alumnos: string;
  evaluacionEjemplo: string;
  correoEjemplo: string;
  // Etiquetas de roles
  roles: Record<string, string>;
  // Etiquetas de vistas y filtros
  ambitoFacultad: string;
  ambitoCarrera: string;
  subtituloSupervisor: string;
  subtituloDocente: string;
  // Etiquetas cortas de pestañas y tablas (con concordancia de género)
  tabSedes: string;
  tabCampus: string;
  tabFacultades: string;
  registradosSedes: string;
  registradosCampus: string;
  registradosFacultades: string;
  registradosCarreras: string;
  vacioSedes: string;
  vacioCampus: string;
  vacioFacultades: string;
  vacioCarreras: string;
  vacioDocentes: string;
  periodo: string;
  periodoCorto: string;
  codigoCarreraLabel: string;
  // Etiquetas hoja OMR PDF
  pdfCampoGrupoPrincipal: string;
  pdfCampoSeccion: string;
}

export const getTerminologia = (modalidad: ModalidadInstancia = 'superior'): Terminologia => {
  if (modalidad === 'escolar') {
    return {
      modalidad: 'escolar',
      modalidadLabel: 'Educación Básica y Media',
      institucionTipo: 'Colegio / Establecimiento',
      adminPanelSubtitulo: 'Gestión de Establecimientos, Ciclos/Niveles, Cursos y Asignaturas',
      sede: 'Establecimiento',
      sedes: 'Establecimientos',
      sedePlaceholder: 'Ej: Sede Principal',
      campus: 'Local / Edificio',
      campusPlural: 'Locales / Edificios',
      campusPlaceholder: 'Ej: Edificio Enseñanza Media',
      facultad: 'Ciclo / Nivel',
      facultades: 'Ciclos / Niveles',
      facultadPlaceholder: 'Ej: Educación Básica · Segundo Ciclo',
      carrera: 'Curso',
      carreras: 'Cursos',
      carreraPlaceholder: 'Ej: 8° Básico A',
      asignatura: 'Asignatura',
      asignaturas: 'Asignaturas',
      asignaturaPlaceholder: 'Ej: Matemática',
      seccion: 'Letra / Grupo',
      seccionPlaceholder: 'Ej: Grupo A',
      docente: 'Profesor',
      docentes: 'Profesores',
      alumno: 'Estudiante',
      alumnos: 'Estudiantes',
      evaluacionEjemplo: 'Ej: Prueba Unidad 2 - Fracciones',
      correoEjemplo: 'profesor@colegio.cl',
      roles: {
        admin: 'Administrador',
        decano: 'Dirección General / Sostenedor',
        jefe_carrera: 'Jefe de UTP / Coordinador',
        director: 'Profesor Jefe / Director',
        docente: 'Profesor',
      },
      ambitoFacultad: 'Mi Ciclo / Nivel',
      ambitoCarrera: 'Mi Curso',
      subtituloSupervisor: 'Supervisa evaluaciones y hojas OMR de los profesores bajo tu coordinación',
      subtituloDocente: 'Selecciona una asignatura para gestionar tus pruebas y hojas OMR',
      tabSedes: 'Establecimientos',
      tabCampus: 'Locales',
      tabFacultades: 'Niveles',
      registradosSedes: 'Establecimientos registrados',
      registradosCampus: 'Locales / Edificios registrados',
      registradosFacultades: 'Ciclos / Niveles registrados',
      registradosCarreras: 'Cursos registrados',
      vacioSedes: 'No hay establecimientos registrados aún.',
      vacioCampus: 'No hay locales o edificios registrados aún.',
      vacioFacultades: 'No hay ciclos o niveles registrados aún.',
      vacioCarreras: 'No hay cursos registrados aún.',
      vacioDocentes: 'No hay profesores asignados aún.',
      periodo: 'Periodo / Semestre',
      periodoCorto: 'Per.',
      codigoCarreraLabel: 'Código del Curso',
      pdfCampoGrupoPrincipal: 'CURSO:',
      pdfCampoSeccion: 'GRUPO:',
    };
  }

  return {
    modalidad: 'superior',
    modalidadLabel: 'Educación Superior',
    institucionTipo: 'Universidad / IP / CFT',
    adminPanelSubtitulo: 'Gestión de Sedes, Campus, Facultades, Carreras y Asignaturas',
    sede: 'Sede',
    sedes: 'Sedes',
    sedePlaceholder: 'Ej: Sede Santiago',
    campus: 'Campus',
    campusPlural: 'Campus',
    campusPlaceholder: 'Ej: Campus Providencia',
    facultad: 'Facultad',
    facultades: 'Facultades',
    facultadPlaceholder: 'Ej: Facultad de Ingeniería',
    carrera: 'Carrera',
    carreras: 'Carreras',
    carreraPlaceholder: 'Ej: Ingeniería Civil en Informática',
    asignatura: 'Asignatura',
    asignaturas: 'Asignaturas',
    asignaturaPlaceholder: 'Ej: Cálculo Multivariable',
    seccion: 'Sección',
    seccionPlaceholder: 'Ej: Sección 1',
    docente: 'Docente',
    docentes: 'Docentes',
    alumno: 'Alumno',
    alumnos: 'Alumnos',
    evaluacionEjemplo: 'Ej: Solemne I - Integrales Dobles',
    correoEjemplo: 'docente@uautonoma.cl',
    roles: {
      admin: 'Administrador',
      decano: 'Decano',
      jefe_carrera: 'Jefe de Carrera',
      director: 'Director de Carrera',
      docente: 'Docente',
    },
    ambitoFacultad: 'Mi Facultad',
    ambitoCarrera: 'Mi Carrera',
    subtituloSupervisor: 'Supervisa evaluaciones y hojas OMR de los docentes bajo tu ámbito académico',
    subtituloDocente: 'Selecciona una asignatura para revisar tus evaluaciones y hojas OMR',
    tabSedes: 'Sedes',
    tabCampus: 'Campus',
    tabFacultades: 'Facultades',
    registradosSedes: 'Sedes registradas',
    registradosCampus: 'Campus registrados',
    registradosFacultades: 'Facultades registradas',
    registradosCarreras: 'Carreras registradas',
    vacioSedes: 'No hay sedes registradas aún.',
    vacioCampus: 'No hay campus registrados aún.',
    vacioFacultades: 'No hay facultades registradas aún.',
    vacioCarreras: 'No hay carreras registradas aún.',
    vacioDocentes: 'No hay docentes asignados aún.',
    periodo: 'Semestre',
    periodoCorto: 'Sem.',
    codigoCarreraLabel: 'Código de Carrera',
    pdfCampoGrupoPrincipal: 'CARRERA:',
    pdfCampoSeccion: 'SECCIÓN:',
  };
};
