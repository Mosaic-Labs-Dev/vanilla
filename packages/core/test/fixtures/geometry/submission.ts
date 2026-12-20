import type { CourseSubmission } from "../../../src/index.js";

// The geometry course map as a chat model sends it to save_course in one go
// (ADR-0161): the same content as the scripted replies in course.ts.
export function geometrySubmission(): CourseSubmission {
  return {
    files: [
      { fileName: "L2.pdf", kind: "lecture", number: 2, year: null },
      { fileName: "Exam.pdf", kind: "past-paper", number: null, year: 2025 },
      { fileName: "Outline.pdf", kind: "syllabus", number: null, year: 2025 },
      { fileName: "L1.pdf", kind: "lecture", number: 1, year: null },
    ],
    syllabus: {
      courseTitle: "Measuring boxes",
      academicYear: "2025–26",
      examFormat: "one written paper",
      topics: [
        {
          id: "rectangles",
          title: "Rectangles",
          summary: "calculate area from side lengths",
          lectures: ["Lecture 1"],
        },
        {
          id: "cuboids",
          title: "Cuboids",
          summary: "calculate volume from base area and height",
          lectures: ["Lecture 2"],
        },
      ],
    },
    lectures: [
      {
        fileName: "L1.pdf",
        sections: [{ title: "Area", firstPage: 2, lastPage: 2 }],
        items: [
          {
            slug: "area",
            label: "Area of a rectangle",
            section: 0,
            subtopic: "Area",
            pages: [2],
            sourceQuote: "The area of a rectangle is its length times its width.",
            exampleQuestion: "What is the area of a rectangle measuring 2 m by 5 m?",
            topicId: "rectangles",
          },
        ],
      },
      {
        fileName: "L2.pdf",
        sections: [
          { title: "Base area", firstPage: 2, lastPage: 2 },
          { title: "Volume", firstPage: 3, lastPage: 3 },
        ],
        items: [
          {
            slug: "base",
            label: "Rectangle area",
            section: 0,
            subtopic: "Base area",
            pages: [2],
            sourceQuote: "To find the area of a rectangle, multiply its length by its width.",
            exampleQuestion: "A rectangular base is 7 cm by 3 cm. What is its area?",
            topicId: "rectangles",
          },
          {
            slug: "volume",
            label: "Volume of a cuboid",
            section: 1,
            subtopic: "Volume",
            pages: [3],
            sourceQuote:
              "To calculate a cuboid's volume, first find the area of its rectangular base. Multiply that area by the height.",
            exampleQuestion:
              "A cuboid has a base area of 5 cm² and a height of 2 cm. What is its volume?",
            topicId: "cuboids",
          },
        ],
      },
    ],
    duplicates: [
      { itemId: "l2-base", sameAs: "l1-area", reason: "Both ask for length times width." },
    ],
    links: [
      {
        // Sent with the duplicate's ID: the server follows it to the survivor.
        from: "l2-base",
        to: "l2-volume",
        confidence: 0.95,
        source: "stated",
        evidence:
          "To calculate a cuboid's volume, first find the area of its rectangular base. Multiply that area by the height.",
        ambiguous: false,
        reason: "Lecture 2 explicitly calls for the rectangular base area first.",
      },
    ],
    papers: [
      {
        fileName: "Exam.pdf",
        sections: [{ name: "A", choose: null, questionNumbers: ["1"] }],
        questions: [
          {
            number: "1",
            share: 1,
            parts: [
              {
                label: "a",
                text: "Find the area of its base.",
                marks: 1,
                starts: "(a) Find the",
                ends: "[1 mark]",
                primary: ["l1-area"],
                secondary: [],
                guess: null,
              },
              {
                label: "b",
                text: "Calculate its volume.",
                marks: 2,
                starts: "(b) Calculate its",
                ends: "[2 marks]",
                primary: ["l2-volume"],
                secondary: ["l1-area"],
                guess: null,
              },
            ],
          },
        ],
      },
    ],
  };
}
