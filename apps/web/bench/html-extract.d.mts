export interface ExtractedPageContent {
  title: string;
  description: string;
  visibleText: string;
  links: string[];
}

export function decodeEntities(value: string): string;
export function extractPageContent(html: string): ExtractedPageContent;
