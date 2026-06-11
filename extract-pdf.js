const fs = require('fs');
const path = require('path');

async function extractPDF() {
    try {
        const pdfjsLib = require('pdfjs-dist/legacy/build/pdf.js');
        const pdfPath = path.join(__dirname, 'Vefa_Soft_Rehberi.pdf');
        const data = new Uint8Array(fs.readFileSync(pdfPath));
        
        const doc = await pdfjsLib.getDocument({ data }).promise;
        console.log('Total pages:', doc.numPages);
        
        let fullText = '';
        for (let i = 1; i <= doc.numPages; i++) {
            const page = await doc.getPage(i);
            const textContent = await page.getTextContent();
            const pageText = textContent.items.map(item => item.str).join(' ');
            fullText += `\n--- Sayfa ${i} ---\n${pageText}\n`;
        }
        
        fs.writeFileSync(path.join(__dirname, 'pdf-content.txt'), fullText, 'utf-8');
        console.log('Text extracted successfully. Length:', fullText.length);
        console.log(fullText.substring(0, 10000));
    } catch (err) {
        console.error('Error:', err.message);
    }
}

extractPDF();
