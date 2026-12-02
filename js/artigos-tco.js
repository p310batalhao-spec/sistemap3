// ====================================================================
// Artigos de TCO — identificação do dispositivo legal pela tipificação
// ====================================================================
// Sem IA: tabela local de palavras-chave → artigo, cobrindo as infrações
// de menor potencial ofensivo mais comuns em TCO (Código Penal, Lei de
// Contravenções Penais, CTB, Lei de Drogas, crimes ambientais, eleitoral).
// Uso: ArtigosTCO.sugerir('PORTE DE ARMA BRANCA') -> 'Art. 19 do Decreto-Lei 3.688/41 (LCP)'
(function (global) {
    'use strict';

    function norm(s) {
        return (s || '').toString().normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
    }

    // Ordem IMPORTA (primeira correspondência vence) — específicos antes.
    const REGRAS = [
        // Lei de Contravenções Penais (Decreto-Lei 3.688/41)
        [/ARMA BRANCA|PORTE.*ARMA.*(BRANCA|IMPROPRIA)/, 'Art. 19 do Decreto-Lei 3.688/41 (LCP)'],
        [/VIAS? DE FATO/, 'Art. 21 do Decreto-Lei 3.688/41 (LCP)'],
        [/PERTURBACAO.*(TRABALHO|SOSSEGO)/, 'Art. 42 do Decreto-Lei 3.688/41 (LCP)'],
        [/PERTURBACAO.*(TRANQUILIDADE|ALGUEM)|PERTURBACAO DA PAZ/, 'Art. 65 do Decreto-Lei 3.688/41 (LCP)'],
        [/IMPORTUNACAO OFENSIVA AO PUDOR/, 'Art. 61 do Decreto-Lei 3.688/41 (LCP)'],
        [/DISPARO.*ARMA|TIRO.*(COMEMORA|AO AR)/, 'Art. 28 do Decreto-Lei 3.688/41 (LCP)'],
        [/JOGO DO BICHO|JOGO DE AZAR/, 'Art. 50/58 do Decreto-Lei 3.688/41 (LCP)'],
        [/EMBRIAGUEZ(?!.*VOLANTE|.*DIRE)/, 'Art. 62 do Decreto-Lei 3.688/41 (LCP)'],

        // Código de Trânsito (Lei 9.503/97)
        [/EMBRIAGUEZ.*(VOLANTE|DIRE)|DIRE.*(ALCOOL|EMBRIAG|INFLUENCIA)|ALCOOL.*DIRE/, 'Art. 306 do CTB (Lei 9.503/97)'],
        [/(SEM|FALTA|AUSENCIA).*(HABILITA|CNH)|DIRE.*SEM.*(HABILITA|CNH)|INABILITAD/, 'Art. 309 do CTB (Lei 9.503/97)'],
        [/RACHA|COMPETICAO.*(NAO AUTORIZADA|VELOCIDADE)|PEGA/, 'Art. 308 do CTB (Lei 9.503/97)'],
        [/PARTICIPA.*CORRIDA|EXIBICAO.*MANOBRA/, 'Art. 311 do CTB (Lei 9.503/97)'],

        // Lei de Drogas (Lei 11.343/06) — porte para consumo
        [/(PORTE|POSSE|USO).*(DROGA|ENTORPEC|SUBSTANCIA)|USUARIO.*DROGA|CONSUMO.*DROGA/, 'Art. 28 da Lei 11.343/06'],

        // Código Penal
        [/AMEACA/, 'Art. 147 do Código Penal'],
        [/LESAO CORPORAL/, 'Art. 129 do Código Penal'],
        [/CALUNIA/, 'Art. 138 do Código Penal'],
        [/DIFAMACAO/, 'Art. 139 do Código Penal'],
        [/INJURIA/, 'Art. 140 do Código Penal'],
        [/\bDANO\b/, 'Art. 163 do Código Penal'],
        [/DESACATO/, 'Art. 331 do Código Penal'],
        [/DESOBEDIENCIA/, 'Art. 330 do Código Penal'],
        [/RESISTENCIA/, 'Art. 329 do Código Penal'],
        [/EXERCICIO ARBITRARIO/, 'Art. 345 do Código Penal'],
        [/\bRIXA\b/, 'Art. 137 do Código Penal'],
        [/MAUS.?TRATOS(?!.*ANIMAL)/, 'Art. 136 do Código Penal'],
        [/OMISSAO DE SOCORRO/, 'Art. 135 do Código Penal'],
        [/IMPORTUNACAO SEXUAL/, 'Art. 215-A do Código Penal'],
        [/ATO OBSCENO/, 'Art. 233 do Código Penal'],
        [/VIOLACAO DE DOMICILIO/, 'Art. 150 do Código Penal'],
        [/APROPRIACAO.*(COISA ACHADA|TESOURO)/, 'Art. 169 do Código Penal'],
        [/FRAUDE.*COMERCIO|ENGANO.*COMERCIO/, 'Art. 175 do Código Penal'],
        [/\bFURTO\b/, 'Art. 155 do Código Penal'],

        // Crimes ambientais (Lei 9.605/98)
        [/MAUS.?TRATOS.*ANIMAL|CRUELDADE.*ANIMAL|ANIMAL.*(MAUS|CRUEL)/, 'Art. 32 da Lei 9.605/98'],
        [/PESCA/, 'Art. 34 da Lei 9.605/98'],
        [/CACA|FAUNA SILVESTRE|ANIMAL SILVESTRE/, 'Art. 29 da Lei 9.605/98'],
        [/DESMATAMENTO|FLORESTA|VEGETACAO|QUEIMADA/, 'Art. 48/50 da Lei 9.605/98'],
        [/AMBIENTAL/, 'Lei 9.605/98 (crimes ambientais)'],

        // Eleitoral (Lei 4.737/65)
        [/BOCA DE URNA|PROPAGANDA.*ELEIT|CRIME.*ELEIT|ELEITORAL/, 'Código Eleitoral (Lei 4.737/65)'],

        // genéricos (fallback por LEI)
        [/CONTRAVENC/, 'Decreto-Lei 3.688/41 (Lei de Contravenções Penais)'],
    ];

    function sugerir(natureza, lei) {
        const t = norm(natureza) + ' | ' + norm(lei);
        for (let i = 0; i < REGRAS.length; i++) {
            if (REGRAS[i][0].test(t)) return REGRAS[i][1];
        }
        // fallback pela "Lei" informada
        const L = norm(lei);
        if (/CONTRAVENC/.test(L)) return 'Decreto-Lei 3.688/41 (Lei de Contravenções Penais)';
        if (/TRANSITO|CTB/.test(L)) return 'Lei 9.503/97 (CTB)';
        if (/DROGA|TOXIC|11\.?343/.test(L)) return 'Art. 28 da Lei 11.343/06';
        if (/AMBIENT/.test(L)) return 'Lei 9.605/98 (crimes ambientais)';
        if (/ELEIT/.test(L)) return 'Código Eleitoral (Lei 4.737/65)';
        if (/PENAL/.test(L)) return 'Código Penal';
        return '';
    }

    global.ArtigosTCO = { sugerir: sugerir };
})(typeof window !== 'undefined' ? window : this);
