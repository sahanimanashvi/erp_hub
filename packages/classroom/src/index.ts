/**
 * The live classroom and the teaching board.
 *
 * Everything here needs a browser (LiveKit, Excalidraw), so load it with
 * next/dynamic and ssr: false.
 */
export { Classroom, type ClassroomProps } from "./Classroom";
export { Recorder } from "./Recorder";
export { Board, type BoardHandle } from "./board/Board";
export { imageToPicture, type PagePicture, pdfToPictures, picturesToPdf } from "./board/pdf";
export { asBoard, type BoardState, emptyBoard } from "./board/types";
